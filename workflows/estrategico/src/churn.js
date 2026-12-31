// Alerta antecipado de churn (automação 21, D-080). Funções puras: testadas em tests/workflows/churn.test.mjs e embutidas em
// GPTM | ESTRATEGICO | CHURN | AVALIACAO (mask, actions, sheets, approvals e decisions de core/src antes).
//
// O analista de IA diz o que o cliente falou (prompts/churn). O risco é regra fixa: pontos dos sinais da IA somados aos do banco
// (casos da automação 4, reclamações da 7 e queda de contato, em churn-people.sql). Nada é enviado ao cliente: retenção é de uma pessoa.

const chMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const chDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const chCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

const CHURN_WHO = { workflow: 'GPTM | ESTRATEGICO | CHURN | AVALIACAO', prefix: 'churn', label: 'CHURN' };
const CHURN_WINDOW_MS = 30 * 86400000;
const CHURN_ALERT_MAX_AGE_MS = 72 * 3600000; // sinal mais velho fica só na planilha (importar o histórico não dispara alertas)
const CHURN_MIN_CONFIDENCE = 0.6;
const CHURN_HIGH = 3, CHURN_MEDIUM = 2;       // 1 ponto é risco baixo: não vira caso
// points: rules.churn.points do cliente pode trocar qualquer um (0 desliga o sinal, até 3).
const CHURN_SIGNALS = {
  leaving: { points: 3, label: 'Quer cancelar ou sair' },
  thinking: { points: 2, label: 'Pensa em sair' },
  competitor: { points: 2, label: 'Compara com concorrente' },
  open_cases: { points: 2, label: 'Mais de um problema sem solução' },
  open_case: { points: 1, label: 'Problema sem solução' },
  billing: { points: 1, label: 'Problema de cobrança' },
  repeated_complaints: { points: 1, label: 'Reclamações repetidas' },
  mood_drop: { points: 1, label: 'Ficou mais insatisfeito' },
  contact_drop: { points: 1, label: 'Queda de contato' },
};
const CHURN_SAID = { leaving: 'leaving', thinking: 'thinking', competitor: 'competitor', billing: 'billing', upset: 'mood_drop' }; // tipo da IA → sinal
const CHURN_STATUS = { in_progress: 'Em contato', resolved: 'Cliente mantido', lost: 'Cliente perdido', false_positive: 'Falso positivo' };
const CHURN_RISK = { high: 'Alto', medium: 'Médio' };

const chJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const chObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const chList = (v) => { const x = chJson(v); return Array.isArray(x) ? x : []; };
const chOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const chTime = (v) => { const t = new Date(v ?? NaN).getTime(); return Number.isNaN(t) ? null : t; };

function churnPoints(rules) {
  const custom = chObj(chJson(rules)) && chObj(chJson(rules).points) ? chJson(rules).points : {};
  return Object.fromEntries(Object.entries(CHURN_SIGNALS).map(([k, s]) => [k, chOwn(custom, k) && Number.isInteger(custom[k]) && custom[k] >= 0 && custom[k] <= 3 ? custom[k] : s.points]));
}

// p: pessoa de churn-people.sql. Devolve o risco médio ou alto, no formato de churn-apply.sql, ou nulo.
function churnRisk(p, rules, nowMs) {
  const points = churnPoints(rules), since = Math.max(nowMs - CHURN_WINDOW_MS, chTime(p.decided_at) ?? 0), found = new Map();
  const add = (key, at, chatId, extra) => {
    if (!points[key] || at === null || at <= since) return;
    const old = found.get(key);
    if (!old || at > old.at) found.set(key, Object.assign({ key, at, chat_id: chatId, evidence: [] }, extra));
  };
  const runs = chList(p.runs).map((r) => Object.assign({}, r, { output: chJson(r.output) })).filter((r) => chObj(r.output)); // da mais nova para a mais antiga
  // Quem ainda não é cliente, ou já saiu, não é risco de churn.
  if (runs.length && ['prospect', 'former'].includes(runs[0].output.relationship)) return null;
  for (const r of runs) {
    const sent = chJson(r.messages) || {};
    for (const s of chList(r.output.signals)) {
      if (!(Number(s.confidence) >= CHURN_MIN_CONFIDENCE)) continue;
      // Piora é em relação a outro dia: irritação numa conversa só, ou de quem já estava mal, não conta aqui.
      if (s.type === 'upset' && !(r.earlier_day === true && ['good', 'neutral'].includes(r.output.mood_before))) continue;
      const evidence = chList(s.evidence).filter((e) => chOwn(sent, String(e.message_id)));
      add(CHURN_SAID[s.type], Math.max(0, ...evidence.map((e) => chTime(sent[e.message_id]) ?? 0)), r.chat_id, { evidence, run: r }); // sem trecho do cliente, a data 0 descarta
    }
  }
  if (found.has('leaving')) found.delete('thinking'); // o mesmo sinal, mais forte
  const facts = [], c = p.complaints, u = p.cases, q = p.contact;
  if (chObj(c)) add('repeated_complaints', chTime(c.last_at), (chList(c.items)[0] || {}).chat_id, { evidence: chList(c.items).map((x) => ({ message_id: x.message_id, quote: x.quote })), fact: `Reclamou em ${c.days} dias diferentes nos últimos 30 dias.` });
  if (chObj(u)) add(Number(u.total) > 1 ? 'open_cases' : 'open_case', chTime(u.last_at), u.chat_id, { fact: Number(u.total) > 1 ? `${u.total} atendimentos terminaram sem solução e continuam pendentes.` : 'Um atendimento terminou sem solução e continua pendente.' });
  if (chObj(q)) add('contact_drop', chTime(q.last_at), q.chat_id, { fact: `Escrevia em cerca de ${Math.round(Number(q.before) / 4)} dias a cada duas semanas; nas últimas duas, ${Number(q.recent) === 0 ? 'não escreveu' : `escreveu em ${q.recent}`}.` });
  const list = [...found.values()].sort((a, b) => points[b.key] - points[a.key] || b.at - a.at || a.key.localeCompare(b.key));
  const total = list.reduce((t, s) => t + points[s.key], 0);
  if (total < CHURN_MEDIUM) return null;
  for (const s of list) if (s.fact) facts.push(s.fact);
  const run = (list.find((s) => s.run) || {}).run || null, said = run ? run.output : {}, seen = new Set();
  const evidence = list.flatMap((s) => s.evidence).filter((e) => { const k = `${e.message_id}\n${e.quote}`; return seen.has(k) ? false : seen.add(k); }).slice(0, 5);
  const text = (v) => chMask(String(v ?? '').replace(/\s+/g, ' ').trim());
  return { chat_id: list[0].chat_id, severity: total >= CHURN_HIGH ? 'high' : 'medium', signals: list.map((s) => s.key), topic: text(said.reason).slice(0, 120) || CHURN_SIGNALS[list[0].key].label,
    justification: [text(said.justification), ...facts].filter(Boolean).join(' ').slice(0, 1200), evidence, run_id: run ? Number(run.run_id) : null, signal_at: new Date(Math.max(...list.map((s) => s.at))).toISOString() };
}
const churnRisks = (tenant, nowMs) => chList(tenant.people).map((p) => churnRisk(p, tenant.rules, nowMs)).filter(Boolean);

const churnLabels = (c) => (c.signals || []).map((s) => CHURN_SIGNALS[s].label);
// Risco alto entra na fila de retenção; o médio aparece na mesma aba, só para acompanhar.
const churnSituation = (c) => (c.status === 'open' ? (c.severity === 'high' ? 'Na fila de retenção' : 'Em observação') : `${CHURN_STATUS[c.status]}, por ${c.decided_by}`);

// c: item de cases em churn-queue.sql.
function churnRow(c) {
  return { case_id: String(c.case_id), aberto_em: chDate(c.created_at), risco: CHURN_RISK[c.severity], cliente: chCore.contactLabel(c.contact), motivo: c.topic || '', justificativa: c.justification || '',
    sinais: churnLabels(c).join('\n'), trechos: (c.evidence || []).map((e) => `"${e.quote}"`).join('\n'), ultimo_sinal: chDate(c.last_signal_at), agente: c.agent_name || '', situacao: churnSituation(c) };
}

// Alerta só do risco alto que ninguém tratou, nunca avisado e com sinal recente. A queda de contato é silêncio: vale a data de hoje.
function churnAlerts(tenant, nowMs) {
  return chList(tenant.cases)
    .filter((c) => c.severity === 'high' && c.status === 'open' && !c.decided_by && !c.alerted_at
      && ((c.signals || []).includes('contact_drop') || nowMs - chTime(c.last_signal_at) <= CHURN_ALERT_MAX_AGE_MS))
    .map((c) => {
      const quote = (c.evidence || [])[0];
      const text = [`Risco alto de cancelamento: ${chCore.contactLabel(c.contact)}`, `Motivo: ${c.topic}`, c.justification, `Sinais: ${churnLabels(c).join('; ')}`, quote ? `"${quote.quote}"` : '',
        `Último sinal em ${chDate(c.last_signal_at)}`, 'Nenhuma mensagem foi enviada ao cliente.'].filter(Boolean).join('\n').slice(0, 2900);
      return { workspace_id: tenant.workspace_id, source: 'a21:churn', dedup_key: String(c.case_id), text, case_id: String(c.case_id) };
    });
}

const CHURN_SHEET = {
  key: 'case_id', mark: 'aberto_em', field: 'status', values: { 'EM CONTATO': 'in_progress', MANTIDO: 'resolved', PERDIDO: 'lost', 'FALSO POSITIVO': 'false_positive', ABERTO: 'open' },
  id: (c) => c.case_id, row: churnRow, current: (c) => c.status, checked: ['aberto_em', 'cliente', 'risco'],
  notes: { changed: 'A linha mudou e já foi atualizada. Confira o cliente e o risco e marque o status de novo.',
    repeated: 'Havia linhas repetidas deste caso. Marque o status de novo nesta linha.', unknown: 'Status desconhecido: use EM CONTATO, MANTIDO, PERDIDO, FALSO POSITIVO ou ABERTO.' },
};
const evaluateChurn = (sheetRows, cases) => chCore.sheetDecisions(sheetRows, cases, CHURN_SHEET);

// applied: IDs que churn-decide.sql alterou.
function churnWrite(workspaceId, evaluation, cases, applied) {
  const done = new Set((applied || []).map(String)), notes = Object.assign({}, evaluation.notes);
  for (const d of evaluation.decisions) if (!done.has(d.id)) notes[d.id] = 'Status não aplicado: este cliente já tem outro caso aberto, ou houve uma falha. Confira e marque de novo.';
  return chCore.decisionWrite(workspaceId, 'churn', evaluation, cases, notes, CHURN_SHEET);
}

const churnFailure = (workspaceId, step, item, nowMs) => chCore.tenantFailure(CHURN_WHO, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { CHURN_WHO, CHURN_SIGNALS, churnPoints, churnRisk, churnRisks, churnRow, churnAlerts, evaluateChurn, churnWrite, churnFailure };
}
