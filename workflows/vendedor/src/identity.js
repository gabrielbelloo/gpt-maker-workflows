// Identidade única do cliente (automação 15, D-072). Funções puras: testadas em tests/workflows/identity.test.mjs e
// embutidas em GPTM | VENDEDOR | IDENTIDADE | VINCULO (mask.js, actions.js, sheets.js, approvals.js e decisions.js de core/src antes).
//
// Regras confirmadas: telefone E.164 ou e-mail idêntico vincula sozinho; qualquer outra coincidência é dúvida para uma
// pessoa decidir. Nada é fundido: vincular é dar o mesmo person_id aos contatos, e todo vínculo pode ser desfeito.
// Decisão de pessoa prevalece: contatos marcados como diferentes nunca são juntados pelo sistema.

const idDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const idCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

const IDENTITY_LIMITS = { contacts: 1000 };
const IDENTITY_REASONS = { exact_phone: 'Telefone igual', exact_email: 'E-mail igual', similar_phone: 'Telefone quase igual (muda o 9 ou o código do país)', similar_name: 'Nome parecido' };
const ID_NOTE_CHANGED = 'A linha mudou e já foi atualizada. Confira os contatos e decida de novo.';
const ID_NOTE_REPEATED = 'Havia linhas repetidas deste par. Decida de novo nesta linha.';
const ID_NOTE_CONFLICT = 'Não aplicada: outra linha diz que contatos destas duas pessoas são diferentes. Corrija aquela decisão primeiro.';

const pairKey = (a, b) => (a < b ? `${a}\n${b}` : `${b}\n${a}`);

// state: linha de identity-state.sql ({contacts, reviews}); decisions: [{review_id, decision: 'same'|'different', by, note}].
// Primeiro valem as decisões das pessoas; depois os contatos novos ou alterados são comparados, do mais antigo ao mais novo.
function identityPlan(state, decisions) {
  const contacts = new Map(state.contacts.map((c) => [c.contact_id, c]));
  const person = new Map();
  const members = new Map();
  const pairs = new Map();
  const near = new Map(); // contato → pares em que aparece
  const changedPairs = new Set();
  const moves = new Map();
  const refused = [];
  const count = { decisions_applied: 0, auto_linked: 0, doubts: 0 };
  let fresh = 0;

  const place = (id, p) => {
    const old = person.get(id);
    if (old) members.get(old).delete(id);
    person.set(id, p);
    if (!members.has(p)) members.set(p, new Set());
    members.get(p).add(id);
  };
  const addPair = (p) => {
    pairs.set(pairKey(p.a, p.b), p);
    for (const id of [p.a, p.b]) { if (!near.has(id)) near.set(id, []); near.get(id).push(p); }
  };
  for (const c of state.contacts) if (c.person_id) place(c.contact_id, c.person_id);
  for (const r of state.reviews) addPair(Object.assign({}, r));

  const move = (id, p, method, by, pair) => { place(id, p); moves.set(id, { method, by, review_a: pair ? pair.a : null, review_b: pair ? pair.b : null }); };
  const setPair = (a, b, values) => {
    let p = pairs.get(pairKey(a, b));
    if (!p) { p = { a, b }; addPair(p); }
    Object.assign(p, { by: null, note: null }, values);
    changedPairs.add(p);
    return p;
  };
  // Pares entre duas pessoas (p1 e p2 são person_id).
  const between = (p1, p2) => {
    const [small, other] = members.get(p1).size <= members.get(p2).size ? [p1, p2] : [p2, p1];
    return [...members.get(small)].flatMap((id) => (near.get(id) || []).filter((p) => person.get(p.a === id ? p.b : p.a) === other));
  };
  const blocked = (p1, p2, except) => between(p1, p2).some((p) => p.status === 'different' && p !== except);

  // Contatos ligados a "start" por vínculos que ainda valem.
  const component = (start) => {
    const seen = new Set([start]);
    const todo = [start];
    while (todo.length) {
      const id = todo.pop();
      for (const p of near.get(id) || []) {
        const next = p.a === id ? p.b : p.a;
        if (!['auto', 'same'].includes(p.status) || seen.has(next) || person.get(next) !== person.get(start)) continue;
        seen.add(next);
        todo.push(next);
      }
    }
    return seen;
  };

  const byId = new Map(state.reviews.map((r) => [String(r.review_id), pairs.get(pairKey(r.a, r.b))]));
  for (const d of decisions || []) {
    const p = byId.get(String(d.review_id));
    if (!p || !person.get(p.a) || !person.get(p.b)) { refused.push({ review_id: String(d.review_id), reason: 'not_found' }); continue; }
    const together = person.get(p.a) === person.get(p.b);
    const human = { reason: p.reason, by: d.by, note: d.note || null };
    if (d.decision === 'same') {
      if (!together) {
        if (blocked(person.get(p.a), person.get(p.b), p)) { refused.push({ review_id: String(d.review_id), reason: 'conflict' }); continue; }
        const target = person.get(p.b);
        for (const id of [...members.get(person.get(p.a))]) move(id, target, 'manual', d.by, p);
      }
      setPair(p.a, p.b, Object.assign(human, { status: 'same' }));
    } else {
      setPair(p.a, p.b, Object.assign(human, { status: 'different' }));
      if (together) {
        const old = person.get(p.a);
        let leaving = component(p.a);
        if (leaving.has(p.b)) { // ainda ligados por outro contato: sai só este, e os outros pares dele voltam a ser dúvida
          leaving = new Set([p.a]);
          for (const q of near.get(p.a)) if (q !== p && ['auto', 'same'].includes(q.status) && person.get(q.a) === old && person.get(q.b) === old) setPair(q.a, q.b, { reason: q.reason, status: 'pending' });
        }
        fresh += 1;
        for (const id of leaving) move(id, `new:${fresh}`, 'manual', d.by, p);
      }
    }
    count.decisions_applied += 1;
  }

  const index = { phone: new Map(), email: new Map(), phone_key: new Map(), name_key: new Map() };
  for (const c of state.contacts) for (const k of Object.keys(index)) if (c[k]) { if (!index[k].has(c[k])) index[k].set(c[k], []); index[k].get(c[k]).push(c.contact_id); }
  const matches = (c, k) => (c[k] ? index[k].get(c[k]).filter((id) => id !== c.contact_id && person.get(id)) : []);

  for (const c of state.contacts) {
    if (!c.work) continue;
    const id = c.contact_id;
    if (!person.get(id)) { fresh += 1; move(id, `new:${fresh}`, 'single', 'auto', null); }
    const mine = () => person.get(id);
    const exact = [...matches(c, 'phone').map((x) => [x, 'exact_phone']), ...matches(c, 'email').map((x) => [x, 'exact_email'])].filter(([x]) => person.get(x) !== mine());
    const doubt = (x, reason) => {
      if (between(mine(), person.get(x)).length) return; // já perguntado ou já decidido
      setPair(id, x, { reason, status: 'pending' });
      count.doubts += 1;
    };
    // Os candidatos já foram separados por alguém: escolher um deles seria adivinhar.
    const people = [...new Set(exact.map(([x]) => person.get(x)))];
    const ambiguous = people.some((p, i) => people.slice(i + 1).some((q) => blocked(p, q)));
    for (const [x, reason] of exact) {
      const theirs = person.get(x);
      if (theirs === mine() || blocked(mine(), theirs)) continue;
      const alone = members.get(mine()).size === 1;
      // Duas pessoas que já reúnem vários contatos não são juntadas por um contato em comum: alguém decide.
      if (ambiguous || (!alone && members.get(theirs).size > 1)) { doubt(x, reason); continue; }
      const p = setPair(id, x, { reason, status: 'auto' });
      if (alone) move(id, theirs, reason, 'auto', p); else move(x, mine(), reason, 'auto', p);
      count.auto_linked += 1;
    }
    for (const x of matches(c, 'phone_key')) if (contacts.get(x).phone !== c.phone && person.get(x) !== mine()) doubt(x, 'similar_phone');
    for (const x of matches(c, 'name_key')) if (person.get(x) !== mine()) doubt(x, 'similar_name');
  }

  const links = [...moves].filter(([id]) => person.get(id) !== (contacts.get(id).person_id || null))
    .map(([id, m]) => Object.assign({ contact_id: id, person: person.get(id) }, m));
  return {
    plan: { links, evaluated: state.contacts.filter((c) => c.work).map((c) => ({ contact_id: c.contact_id, key: c.now_key })),
      reviews: [...changedPairs].map((p) => ({ a: p.a, b: p.b, reason: p.reason, status: p.status, by: p.by, note: p.note })) },
    refused, count: Object.assign({ evaluated: state.contacts.filter((c) => c.work).length }, count),
  };
}

const identityContact = idCore.contactLabel;

function identityStatus(r) {
  if (r.status === 'auto') return 'Vinculados automaticamente';
  if (r.status === 'same') return `Mesma pessoa, por ${r.decided_by}`;
  if (r.status === 'different') return `Pessoas diferentes, por ${r.decided_by}`;
  return 'Aguardando decisão';
}

// r: item de reviews em identity-queue.sql.
function identityRow(r) {
  const doubt = r.status === 'pending' && String(r.reason).startsWith('exact_') ? ', mas cada um já está ligado a outros contatos' : '';
  return { review_id: String(r.review_id), criada_em: idDate(r.created_at), contato: identityContact(r.a), candidato: identityContact(r.b),
    motivo: `${IDENTITY_REASONS[r.reason] || r.reason}${doubt}`, situacao: identityStatus(r) };
}

const ID_SHEET = {
  key: 'review_id', mark: 'criada_em', field: 'decisao', values: { 'MESMA PESSOA': 'same', 'PESSOAS DIFERENTES': 'different' },
  id: (r) => r.review_id, row: identityRow, current: (r) => r.status, checked: ['criada_em', 'contato', 'candidato', 'motivo'],
  notes: { changed: ID_NOTE_CHANGED, repeated: ID_NOTE_REPEATED, unknown: 'Decisão desconhecida: use MESMA PESSOA ou PESSOAS DIFERENTES.' },
};

// sheetRows: linhas da aba; reviews: identity-queue.sql do mesmo cliente. A decisão pode mudar: vale a que está na planilha.
function evaluateIdentity(sheetRows, reviews) {
  const out = idCore.sheetDecisions(sheetRows, reviews, ID_SHEET);
  out.decisions = out.decisions.map(({ id, ...d }) => ({ review_id: id, ...d }));
  return out;
}

// Pedido de gravação da aba com a situação atual do banco. Dúvida que deixou de fazer sentido depois das decisões também sai.
function identityWrite(workspaceId, evaluation, reviews, refused) {
  const notes = Object.assign({}, evaluation.notes);
  for (const r of refused || []) notes[r.review_id] = r.reason === 'conflict' ? ID_NOTE_CONFLICT : 'Decisão não aplicada: par não encontrado.';
  return idCore.decisionWrite(workspaceId, 'identity', evaluation, reviews, notes, ID_SHEET);
}

const identityFailure = (workspaceId, step, item, nowMs) => idCore.tenantFailure(
  { workflow: 'GPTM | VENDEDOR | IDENTIDADE | VINCULO', prefix: 'identity', label: 'IDENTIDADE' }, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { IDENTITY_LIMITS, ID_NOTE_CHANGED, ID_NOTE_REPEATED, ID_NOTE_CONFLICT, identityPlan, identityContact, identityStatus, identityRow, evaluateIdentity, identityWrite, identityFailure };
}
