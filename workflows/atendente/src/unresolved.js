// Detector de problemas não resolvidos (automação 4, D-076). Funções puras: testadas em tests/workflows/unresolved.test.mjs e
// embutidas em GPTM | ATENDENTE | NAO RESOLVIDOS | ANALISE e | RESUMO (mask, actions, sheets, approvals e decisions de core/src antes).
//
// O analista de IA diz o assunto, o resultado, a gravidade e a insatisfação (prompts/unresolved). Os outros sinais são regra fixa sobre
// as mensagens do banco (unresolved-jobs.sql). Só uma pessoa muda a situação de um caso.

const urMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const urDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const urCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

const UNRESOLVED_LIMITS = { jobs: 50 };
const UNRESOLVED_WHO = { workflow: 'GPTM | ATENDENTE | NAO RESOLVIDOS | ANALISE', prefix: 'nao-resolvidos', label: 'NAO RESOLVIDOS' };
const CASE_ALERT_MAX_AGE_MS = 24 * 3600000; // atendimento encerrado há mais tempo fica só na planilha
const SEVERITIES = { low: 'Leve', medium: 'Média', high: 'Grave' };
const CASE_SIGNALS = {
  unanswered: 'Última mensagem do cliente sem resposta',
  dissatisfaction: 'Cliente insatisfeito',
  closed_pending: 'Encerrado com algo pendente',
  no_human_reply: 'Transferido e nenhuma pessoa respondeu',
  returned: 'Voltou com o mesmo assunto',
  no_solution: 'Terminou sem solução',
};
const urJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const urObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const urList = (v) => { const x = urJson(v); return Array.isArray(x) ? x : []; };

// job: linha de unresolved-jobs.sql. Devolve o caso a abrir, { open: false } ou nulo (resposta que não existe mais).
function unresolvedCase(job) {
  const o = urJson(job.output);
  if (!urObj(o)) return null;
  const customer = new Set(urList(job.customer_message_ids)); // insatisfação só vale na voz do cliente
  const angry = urList(o.dissatisfaction).flatMap((d) => urList(d.evidence)).filter((e) => customer.has(e.message_id));
  const repeats = urList(job.previous_ids).includes(o.repeats) ? o.repeats : null;
  const signals = [];
  if (job.last_role === 'user' && o.pending === 'company') signals.push('unanswered');
  if (angry.length) signals.push('dissatisfaction');
  if (job.last_role === 'assistant' && o.pending !== 'none') signals.push('closed_pending');
  if (job.transferred === true && job.human_replied !== true) signals.push('no_human_reply');
  // Sem pedido segundo a IA, mas com um destes sinais, ainda é caso. "Resolvido" encerra a questão.
  const open = o.outcome === 'unresolved' || (o.outcome === 'no_request' && signals.some((s) => s !== 'closed_pending'));
  const seen = new Set();
  const evidence = [...urList(o.evidence), ...angry].filter((e) => { const k = `${e.message_id}\n${e.quote}`; return seen.has(k) ? false : seen.add(k); }).slice(0, 5);
  // Sem trecho que comprove, só a transferência sem resposta (fato do banco) abre caso.
  if (!open || (!evidence.length && !signals.includes('no_human_reply'))) return { open: false };
  if (repeats) signals.push('returned');
  if (!signals.length) signals.push('no_solution');
  return { open: true, severity: o.severity, signals, topic: urMask(String(o.subject).trim()) || 'Sem assunto', justification: urMask(String(o.justification).trim()) || 'Sem justificativa',
    evidence, repeats }; // os trechos já vêm mascarados do ANALISTA | CHAMADA
}

const CASE_STATUS = { open: 'Aberto', in_progress: 'Em tratamento', resolved: 'Resolvido', false_positive: 'Falso positivo' };
const caseSignals = (c) => (c.signals || []).map((s) => (s === 'returned' && c.repeats_ended_at ? `${CASE_SIGNALS[s]} (atendimento de ${urDate(c.repeats_ended_at).slice(0, 5)})` : CASE_SIGNALS[s]));

// c: item de cases em unresolved-queue.sql.
function caseRow(c) {
  return { case_id: String(c.case_id), aberto_em: urDate(c.created_at), gravidade: SEVERITIES[c.severity], cliente: urCore.contactLabel(c.contact), assunto: c.topic || '',
    motivo: c.justification || '', sinais: caseSignals(c).join('\n'), trechos: (c.evidence || []).map((e) => `"${e.quote}"`).join('\n'), agente: c.agent_name || '',
    encerrado_em: urDate(c.ended_at), situacao: CASE_STATUS[c.status] + (c.decided_by ? `, por ${c.decided_by}` : '') };
}

// Alerta só do caso grave, ainda aberto, nunca avisado e de atendimento recente.
function caseAlerts(tenant, nowMs) {
  return urList(tenant.cases)
    .filter((c) => c.severity === 'high' && c.status === 'open' && !c.alerted_at && nowMs - new Date(c.ended_at).getTime() <= CASE_ALERT_MAX_AGE_MS)
    .map((c) => {
      const quote = (c.evidence || [])[0];
      const text = [`Atendimento encerrado sem solução (grave): ${urCore.contactLabel(c.contact)}`, `Assunto: ${c.topic}`, c.justification, `Sinais: ${caseSignals(c).join('; ')}`,
        quote ? `"${quote.quote}"` : '', `Encerrado em ${urDate(c.ended_at)}`].filter(Boolean).join('\n').slice(0, 2900);
      return { workspace_id: tenant.workspace_id, source: 'a4:caso', dedup_key: String(c.case_id), text, case_id: String(c.case_id) };
    });
}

const CASE_SHEET = {
  key: 'case_id', mark: 'aberto_em', field: 'status', values: { 'EM TRATAMENTO': 'in_progress', RESOLVIDO: 'resolved', 'FALSO POSITIVO': 'false_positive', ABERTO: 'open' },
  id: (c) => c.case_id, row: caseRow, current: (c) => c.status, checked: ['aberto_em', 'cliente', 'assunto'],
  notes: { changed: 'A linha mudou e já foi atualizada. Confira o cliente e marque o status de novo.',
    repeated: 'Havia linhas repetidas deste caso. Marque o status de novo nesta linha.', unknown: 'Status desconhecido: use EM TRATAMENTO, RESOLVIDO, FALSO POSITIVO ou ABERTO.' },
};
const evaluateCases = (sheetRows, cases) => urCore.sheetDecisions(sheetRows, cases, CASE_SHEET);

// applied: IDs que unresolved-decide.sql alterou.
function caseWrite(workspaceId, evaluation, cases, applied) {
  const done = new Set((applied || []).map(String));
  const notes = Object.assign({}, evaluation.notes);
  for (const d of evaluation.decisions) if (!done.has(d.id)) notes[d.id] = 'Status não aplicado: tente de novo.';
  return urCore.decisionWrite(workspaceId, 'unresolved', evaluation, cases, notes, CASE_SHEET);
}

const unresolvedFailure = (workspaceId, step, item, nowMs) => urCore.tenantFailure(UNRESOLVED_WHO, workspaceId, step, item, nowMs);

// row: linha de unresolved-week.sql (última semana completa). Nulo: nenhum atendimento analisado na semana.
function caseWeek(row) {
  const analyzed = Number(row.analyzed) || 0;
  if (!analyzed) return null;
  const cases = urList(row.cases);
  const count = (f) => cases.filter(f).length;
  const top = (labels, max) => {
    const totals = new Map();
    for (const label of labels) totals.set(label, (totals.get(label) || 0) + 1);
    return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([k, n]) => `${k}: ${n}`).join('\n');
  };
  const topics = new Map(); // o mesmo assunto com outra caixa conta junto
  for (const c of cases) if (c.topic) { const k = c.topic.trim().toLowerCase(); if (!topics.has(k)) topics.set(k, c.topic.trim()); }
  const day = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return { workspace_id: row.workspace_id, tab: 'unresolved_weeks', mode: 'write', rows: [{
    semana: row.week_start, periodo: `${day(row.week_start)} a ${day(row.week_end)}`, atendimentos: analyzed, casos: cases.length, percentual: Math.round((cases.length / analyzed) * 100),
    semana_anterior: Number(row.previous_analyzed) > 0 ? Number(row.previous_cases) : null,
    graves: count((c) => c.severity === 'high'), medios: count((c) => c.severity === 'medium'), leves: count((c) => c.severity === 'low'),
    sinais: top(cases.flatMap((c) => c.signals).map((s) => CASE_SIGNALS[s]), 10), assuntos: top(cases.filter((c) => c.topic).map((c) => topics.get(c.topic.trim().toLowerCase())), 10),
    pendentes: count((c) => c.status === 'open' || c.status === 'in_progress'), resolvidos: count((c) => c.status === 'resolved'), falsos: count((c) => c.status === 'false_positive'),
  }] };
}

if (typeof module !== 'undefined') {
  module.exports = { UNRESOLVED_LIMITS, UNRESOLVED_WHO, CASE_SIGNALS, unresolvedCase, caseRow, caseAlerts, evaluateCases, caseWrite, unresolvedFailure, caseWeek };
}
