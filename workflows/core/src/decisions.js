// Decisões de pessoas numa aba da planilha (D-009, D-070). Funções puras: testadas em tests/workflows/decisions.test.mjs
// e embutidas em quem lê decisões (src/mask.js e src/sheets.js vêm antes).
//
// Uma decisão só vale se a pessoa viu a linha como o sistema a escreveu. Linha alterada é restaurada e a decisão, limpa.

const decSame = typeof sheetSame === 'function' ? sheetSame : require('./sheets.js').sheetSame;

const decMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('./mask.js').maskPersonalData;

const CHANNEL_NAMES = { Z_API: 'WhatsApp', WHATSAPP: 'WhatsApp', CLOUD_API: 'WhatsApp', WIDGET: 'Site', INSTAGRAM: 'Instagram', MESSENGER: 'Messenger', TELEGRAM: 'Telegram', MERCADO_LIVRE: 'Mercado Livre' };
const DEC_MARK = /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/; // nossa marca: a data de criação

// sheetRows: linhas lidas da aba. items: registros do banco que a aba mostra. o: {
//   key e mark (colunas do ID e da data de criação), field (coluna da decisão), values ({'TEXTO NA PLANILHA': valor}),
//   id(item), row(item) (linha esperada), checked (colunas conferidas, ou função da decisão), current(item) (decisão já aplicada),
//   ou, quando a decisão é um pedido que sai da planilha depois de aplicado: done(item, linha, decisão) (já aplicado) e
//   problem(item, linha, decisão) (aviso do que falta), input (coluna com o valor digitado),
//   notes: { changed, repeated, unknown } }.
// Devolve as decisões novas ({id, decision, by, note, value}), os avisos por ID, as decisões a limpar e as linhas a tirar.
function sheetDecisions(sheetRows, items, o) {
  const byId = new Map(items.map((x) => [String(o.id(x)), x]));
  const out = { decisions: [], notes: {}, clear: [], delete_keys: [], shown: [] };
  const groups = new Map();
  for (const r of sheetRows || []) {
    const id = String(r[o.key] ?? '').trim();
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(r);
  }
  out.shown = [...groups.keys()].filter((id) => byId.has(id));
  const value = (x) => String(x[o.field] ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  for (const [id, rows] of groups) {
    const item = byId.get(id);
    if (!item) { // só sai da planilha a linha com a nossa marca
      if (rows.every((x) => DEC_MARK.test(String(x[o.mark] ?? '').trim()))) out.delete_keys.push(id);
      continue;
    }
    if (!rows.some((x) => value(x) !== '')) {
      const kept = rows.map((x) => String(x.aviso ?? '')).find((n) => n === o.notes.changed || n === o.notes.repeated);
      if (kept) out.notes[id] = kept;
      continue;
    }
    if (rows.length > 1) { out.notes[id] = o.notes.repeated; out.clear.push(id); continue; }
    const decision = o.values[value(rows[0])]; // o texto vem em maiúsculas: nunca casa com o protótipo
    if (decision && o.current && o.current(item) === decision) continue; // já aplicada
    if (decision && o.done && o.done(item, rows[0], decision)) { out.clear.push(id); continue; }
    const expected = o.row(item);
    if ((typeof o.checked === 'function' ? o.checked(decision) : o.checked).some((k) => !decSame(rows[0][k], expected[k]))) { out.notes[id] = o.notes.changed; out.clear.push(id); continue; }
    const by = String(rows[0].responsavel ?? '').trim();
    if (!decision) { out.notes[id] = o.notes.unknown; continue; }
    if (!by || by.length > 100 || /^(auto|ai)$/i.test(by)) { out.notes[id] = 'Decisão não aplicada: preencha o Responsável.'; continue; }
    const problem = o.problem ? o.problem(item, rows[0], decision) : '';
    if (problem) { out.notes[id] = problem; continue; }
    out.decisions.push(Object.assign({ id, decision, by, note: String(rows[0].observacao ?? '').trim().slice(0, 500) },
      o.input ? { value: String(rows[0][o.input] ?? '').trim() } : {}));
  }
  return out;
}

// Pedido de gravação da aba com a situação atual do banco. notes: avisos por ID; keep: o resultado de sheetDecisions.
function decisionWrite(workspaceId, tab, keep, items, notes, o) {
  const now = new Set(items.map((x) => String(o.id(x))));
  return { workspace_id: workspaceId, tab, mode: 'write', delete_duplicates: true,
    delete_keys: [...new Set([...keep.delete_keys, ...keep.shown.filter((id) => !now.has(id))])],
    rows: items.map((x) => {
      const id = String(o.id(x));
      return Object.assign({}, o.row(x), { aviso: notes[id] || '' }, keep.clear.includes(id) ? { _clear: [o.field] } : {});
    }) };
}

// Falha de banco de um cliente → evento do GPTM | CORE | ERROS | TRATAMENTO (no máximo um por hora). Os outros clientes seguem.
// who: { workflow, prefix (no ID da falha), label (na mensagem) }.
function tenantFailure(who, workspaceId, step, item, nowMs) {
  const e = item && item.error;
  // O node Postgres devolve o erro copiado, em que "message" se perde e sobra "description" ou "messages".
  const text = (e && typeof e === 'object' ? e.message || e.description || (Array.isArray(e.messages) && e.messages[0]) : e) || 'sem resultado';
  return { workspace_id: workspaceId, workflow: { name: who.workflow },
    execution: { id: `${who.prefix}:${workspaceId}:${step}:${new Date(nowMs).toISOString().slice(0, 13)}`, lastNodeExecuted: step,
      error: { message: decMask(`${who.label} - ws=${workspaceId}: ${step}: ${text}`).slice(0, 500) } } };
}

// Contato como uma pessoa o reconhece, sem o telefone inteiro. info: { name, tail (final do telefone), channels }.
function contactLabel(info) {
  const x = info || {};
  const channels = [...new Set((Array.isArray(x.channels) ? x.channels : []).map((c) => CHANNEL_NAMES[c] || String(c)))].sort();
  return [x.name || 'Sem nome', channels.join(' e '), x.tail ? `final ${x.tail}` : ''].filter(Boolean).join(' · ');
}

if (typeof module !== 'undefined') {
  module.exports = { CHANNEL_NAMES, sheetDecisions, decisionWrite, tenantFailure, contactLabel };
}
