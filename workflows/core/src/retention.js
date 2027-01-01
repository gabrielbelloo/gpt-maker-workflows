// Retenção de dados pessoais (D-010, D-059). Funções puras: testadas em tests/workflows/retention.test.mjs e
// embutidas no GPTM | CORE | MANUTENCAO | RETENCAO pelo workflows/tools/build.py.
// De hora em hora, em rodadas de até `batch` linhas por tabela, até `max_rounds` rodadas por execução; o que não
// couber fica para a execução seguinte, sem segurar o banco.

const RETENTION_LIMITS = { months: 12, batch: 10000, max_rounds: 10, report_hour_utc: 3 };
const RETENTION_TABLES = ['messages', 'interactions', 'inbound_events', 'interaction_events', 'analyst_runs', 'external_actions', 'processing_failures',
  'contacts', 'chats', 'opportunity_signals', 'commercial_fields', 'commercial_field_changes', 'commercial_suggestions', 'recovery_attempts', 'contact_opt_outs', 'cases', 'attendants', 'voc_items', 'unanswered_questions'];
const OPEN_KEYS = ['inbound_events_open', 'external_actions_open'];

// input: item que disparou o workflow. Agendado: tudo, de verdade. Entrada de teste: only_workspace, dry_run e,
// só com only_workspace, um lote menor (para exercitar as rodadas).
function retentionParams(input) {
  const i = input !== null && typeof input === 'object' ? input : {};
  const only = typeof i.only_workspace === 'string' && /^[A-Za-z0-9]{1,64}$/.test(i.only_workspace) ? i.only_workspace : '';
  const batch = only && Number.isInteger(i.batch) && i.batch >= 1 && i.batch <= RETENTION_LIMITS.batch ? i.batch : RETENTION_LIMITS.batch;
  return { months: RETENTION_LIMITS.months, batch, max_rounds: RETENTION_LIMITS.max_rounds,
    only_workspace: only, dry_run: i.dry_run === true };
}

function toCounts(row, keys) {
  const r = row !== null && typeof row === 'object' ? row : {};
  const out = {};
  for (const k of keys) out[k] = Number(r[k]) || 0;
  return out;
}

const isTrue = (v) => v === true || v === 't';

// Soma uma rodada ao acumulado (prev: null na primeira). row: retention-purge.sql; chatsRow: retention-chats.sql.
function accumulate(prev, row, chatsRow) {
  const ch = chatsRow !== null && typeof chatsRow === 'object' ? chatsRow : {};
  const add = toCounts({ ...row, chats: ch.chats }, RETENTION_TABLES);
  const purged = toCounts(prev && prev.purged, RETENTION_TABLES);
  for (const k of RETENTION_TABLES) purged[k] += add[k];
  return { rounds: (prev ? prev.rounds : 0) + 1, purged, more: isTrue(row.more) || isTrue(ch.more), open: toCounts(row, OPEN_KEYS) };
}

function shouldContinue(acc, params) {
  return acc.more === true && acc.rounds < params.max_rounds;
}

// Itens abertos além do prazo não são expurgados (estão em andamento): aviso uma vez por dia, no tratamento de erros.
function openItemsEvents(acc, now) {
  const total = OPEN_KEYS.reduce((a, k) => a + (acc.open[k] || 0), 0);
  if (!total || new Date(now).getUTCHours() !== RETENTION_LIMITS.report_hour_utc) return [];
  return [{ workspace_id: null, workflow: { name: 'GPTM | CORE | MANUTENCAO | RETENCAO' },
    execution: { id: `retention:open:${new Date(now).toISOString().slice(0, 10)}`, lastNodeExecuted: 'Expurgar',
      error: { message: `RETENCAO permanent itens abertos além do prazo (dados pessoais retidos): eventos na fila ${acc.open.inbound_events_open}, ações em andamento ${acc.open.external_actions_open}` } } }];
}

// Resultado: prévia (dry_run) ou acumulado do expurgo.
function retentionResult(params, preview, acc) {
  const out = { dry_run: params.dry_run, months: params.months, scope: params.only_workspace || 'all' };
  if (params.dry_run) {
    out.due = toCounts(preview, RETENTION_TABLES.concat(OPEN_KEYS));
  } else {
    Object.assign(out, { rounds: acc.rounds, purged: acc.purged, more: acc.more, open: acc.open });
  }
  return out;
}

if (typeof module !== 'undefined') {
  module.exports = { RETENTION_LIMITS, RETENTION_TABLES, retentionParams, accumulate, shouldContinue, openItemsEvents, retentionResult };
}
