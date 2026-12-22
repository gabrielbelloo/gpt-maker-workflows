// Testes (mock) da automação 14: workflows/estrategico/src/credits.js. Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../../workflows/estrategico/src/credits.js');
const NOW = Date.parse('2026-12-22T08:30:00Z'); // terça, 05:30 em Brasília
const TODAY = '2026-12-22';

// Consumo por dia: {n: créditos}, n = dias antes de hoje. first = primeiro consumo conhecido.
function row(usage, extra = {}) {
  const usages = Object.entries(usage).map(([n, credits]) => ({ agent_id: 'AG1', agent_name: 'Vendas', day: C.addDays(TODAY, -n), model: 'M1', credits }));
  const days = usages.map((u) => u.day).sort();
  return { workspace_id: 'WS1', name: 'Cliente', credit_rules: null, balance: null, balance_at: new Date(NOW - 1000).toISOString(),
    usages, first_days: days.length ? [{ agent_id: 'AG1', day: days[0] }] : [], ...extra };
}
const flat = (value, from = 2, to = 20) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [i + from, value]));

test('regras: padrões, valores do cliente e valores inválidos', () => {
  assert.deepEqual(C.creditRules(null), { anomaly_factor: 2, median_window_days: 14, min_daily_credits: 50, min_history_days: 7 });
  assert.equal(C.creditRules({ anomaly_factor: 3 }).anomaly_factor, 3);
  assert.equal(C.creditRules({ anomaly_factor: 'x', median_window_days: 999 }).median_window_days, 14);
  assert.equal(C.creditRules({ median_window_days: 7, min_history_days: 20 }).min_history_days, 7);
});

test('dia da API: vira à meia-noite de Brasília, não de UTC', () => {
  assert.equal(C.dayOf(Date.parse('2026-12-18T02:59:00Z')), '2026-12-17');
  assert.equal(C.dayOf(Date.parse('2026-12-18T03:00:00Z')), '2026-12-18');
});

test('leituras: saldo por cliente, meses por agente; primeira coleta importa 90 dias, depois relê 5', () => {
  const t = (last) => [{ workspace_id: 'WS1', history_import_days: '90', agents: JSON.stringify([{ agent_id: 'AG1', last_fetched_day: last }]) }];
  assert.deepEqual(C.planReads(t(null), NOW).map((r) => r.ref), ['balance:WS1', 'usage:AG1:2026-9', 'usage:AG1:2026-10', 'usage:AG1:2026-11', 'usage:AG1:2026-12']);
  assert.deepEqual(C.planReads(t('2026-12-21'), NOW).map((r) => r.ref), ['balance:WS1', 'usage:AG1:2026-12']);
  assert.deepEqual(C.planReads(t('2026-12-03'), NOW).map((r) => r.ref), ['balance:WS1', 'usage:AG1:2026-11', 'usage:AG1:2026-12']);
  assert.ok(C.planReads(t(null), NOW).every((r) => r.method === 'GET' && r.return_errors));
  assert.deepEqual(C.planReads([{ workspace_id: 'x/../y', agents: [] }, { workspace_id: 'WS1', agents: [{ agent_id: '../x' }] }], NOW).map((r) => r.ref), ['balance:WS1']);
});

test('leituras: virada de ano', () => {
  const r = C.planReads([{ workspace_id: 'WS1', agents: [{ agent_id: 'AG1', last_fetched_day: '2027-01-02' }] }], Date.parse('2027-01-03T12:00:00Z'));
  assert.deepEqual(r.map((x) => x.ref), ['balance:WS1', 'usage:AG1:2026-12', 'usage:AG1:2027-1']);
});

const READS = C.planReads([{ workspace_id: 'WS1', agents: [{ agent_id: 'AG1', last_fetched_day: '2026-12-03' }, { agent_id: 'AG2', last_fetched_day: '2026-12-21' }] }], NOW);
const use = (day, credits, extra) => ({ year: 2026, month: 12, day, model: 'M1', credits, ...extra });
const ok = (ref, data) => ({ ok: true, ref, data });
const NOV = ok('usage:AG1:2026-11', { total: 0, data: [] });

test('normalização: casa pela referência, soma linhas repetidas, modelo estranho vira UNKNOWN', () => {
  const n = C.normalizeReads(READS, [ok('usage:AG1:2026-12', { data: [use(5, 3), use(5, 4), use(6, 1, { model: 'a b<' })] }), NOV,
    ok('balance:WS1', { credits: 10, status: 'TRIAL' }), ok('usage:AG2:2026-12', { data: [] })]);
  assert.deepEqual(n.balances, [{ workspace_id: 'WS1', credits: 10, plan_status: 'TRIAL' }]);
  assert.deepEqual(n.usages.map((u) => [u.agent_id, u.day, u.model, u.credits]), [['AG1', '2026-12-05', 'M1', 7], ['AG1', '2026-12-06', 'UNKNOWN', 1]]);
  assert.equal(n.failures.length, 0);
});

test('normalização: um mês com falha descarta só aquele agente (sem buraco no histórico)', () => {
  const n = C.normalizeReads(READS, [{ ok: false, ref: 'usage:AG1:2026-11', error_class: 'transient', error_code: 'timeout', error: 'x' },
    ok('usage:AG1:2026-12', { data: [use(5, 3)] }), ok('usage:AG2:2026-12', { data: [use(5, 9)] }), ok('balance:WS1', { credits: 1 })]);
  assert.deepEqual(n.usages.map((u) => u.agent_id), ['AG2']);
  assert.deepEqual(n.failures.map((f) => [f.ref, f.error_code]), [['usage:AG1:2026-11', 'timeout']]);
});

test('normalização: resposta fora do formato é falha, não dado; saldo não finito fica nulo', () => {
  for (const data of [null, 'x', {}, { data: [use(31, -1)] }, { data: [use('5', 1)] }, { data: [use(5, 1, { month: 11 })] }, { data: [use(32, 1)] }]) {
    const n = C.normalizeReads(READS, [ok('usage:AG2:2026-12', data)]);
    assert.ok(n.failures.some((f) => f.ref === 'usage:AG2:2026-12' && f.error_code === 'unexpected_response'), JSON.stringify(data));
  }
  assert.equal(C.normalizeReads(READS, [ok('balance:WS1', { credits: null })]).balances[0].credits, null);
  assert.equal(C.normalizeReads(READS, [ok('balance:WS1', {})]).balances.length, 0);
  assert.equal(C.normalizeReads(READS, [{ error: { message: 'caiu' } }]).failures.length, READS.length);
});

test('mediana', () => {
  assert.deepEqual([C.median([]), C.median([3, 1, 2]), C.median([4, 1, 2, 3])], [null, 2, 2.5]);
});

const days = (r) => C.anomalyAlerts([r], NOW).map((a) => a.dedup_key);

test('anomalia: só acima de 2× a mediana dos 14 dias anteriores', () => {
  assert.deepEqual(days(row({ ...flat(100), 1: 200 })), [], 'igual a 2× não é anomalia');
  const [a] = C.anomalyAlerts([row({ ...flat(100), 1: 201 })], NOW);
  assert.equal(a.dedup_key, '2026-12-21');
  assert.deepEqual(a.anomalies.map((x) => [x.scope, x.credits, x.median]), [['total', 201, 100], ['AG1', 201, 100]]);
  assert.match(a.text, /21\/12 — Cliente/);
});

test('anomalia: o dia de hoje (parcial) nunca é avaliado', () => {
  assert.deepEqual(days(row({ ...flat(100, 1), 0: 5000 })), []);
});

test('anomalia: dias sem consumo contam como zero, com piso de créditos', () => {
  assert.deepEqual(days(row({ 1: 60, 20: 100 })), ['2026-12-21'], 'mediana 0 e acima do piso');
  assert.deepEqual(days(row({ 1: 49, 20: 100 })), [], 'abaixo do piso');
});

test('anomalia: sem 7 dias de histórico não avalia', () => {
  assert.deepEqual(days(row({ ...flat(100, 2, 7), 1: 900 })), []);
  assert.deepEqual(days(row({ ...flat(100, 2, 8), 1: 900 })), ['2026-12-21']);
});

test('anomalia: reavalia os 3 últimos dias fechados', () => {
  assert.deepEqual(days(row({ ...flat(100, 1), 3: 900 })), ['2026-12-19']);
  assert.deepEqual(days(row({ ...flat(100, 1), 4: 900 })), []);
});

test('anomalia: agente fora do padrão aparece mesmo com o total normal', () => {
  const r = row(flat(1000, 1));
  for (let n = 1; n <= 20; n += 1) r.usages.push({ agent_id: 'AG2', agent_name: null, day: C.addDays(TODAY, -n), model: 'M1', credits: n === 1 ? 90 : 10 });
  r.first_days.push({ agent_id: 'AG2', day: C.addDays(TODAY, -20) });
  const [a] = C.anomalyAlerts([r], NOW);
  assert.deepEqual(a.anomalies.map((x) => x.scope), ['AG2']);
  assert.match(a.text, /Agente AG2: 90 créditos/);
});

const proj = (r) => C.weeklyReport(r, NOW).projection;

test('projeção: saldo ÷ média de 14 dias; só com saldo finito, recente e com histórico', () => {
  assert.deepEqual(proj(row(flat(100, 1), { balance: '1050' })), { balance: 1050, daily_average: 100, days_left: 10, runs_out_on: '2027-01-01' });
  assert.equal(proj(row(flat(100, 1))), null, 'saldo nulo');
  assert.equal(proj(row(flat(100, 1), { balance: 1000, balance_at: new Date(NOW - 3 * 86400000).toISOString() })), null, 'saldo antigo');
  assert.equal(proj(row(flat(100, 1), { balance: 1000, balance_at: null })), null);
  assert.equal(proj(row(flat(100, 1, 3), { balance: 1000 })).days_left, null, 'pouco histórico');
  assert.equal(proj(row({ 20: 5 }, { balance: 1000 })).days_left, null, 'sem consumo na janela');
});

test('relatório: última semana fechada, comparação só quando há semana anterior', () => {
  const r = C.weeklyReport(row({ ...flat(10, 1), 5: 40 }), NOW);
  assert.deepEqual([r.week_start, r.week_end, r.credits, r.previous_credits, r.change_pct], ['2026-12-14', '2026-12-20', 100, 70, 43]);
  assert.equal(r.by_day.length, 7);
  assert.deepEqual(r.by_agent, [{ id: 'AG1', name: 'Vendas', credits: 100 }]);
  const recent = C.weeklyReport(row(flat(10, 1, 10)), NOW);
  assert.deepEqual([recent.previous_credits, recent.change_pct], [null, null]);
  const empty = C.weeklyReport(row({}), NOW);
  assert.deepEqual([empty.credits, empty.by_agent, empty.anomalies], [0, [], []]);
});

test('relatório: na segunda-feira, a semana é a que terminou ontem', () => {
  const r = C.weeklyReport(row(flat(10, 1)), Date.parse('2026-12-21T10:00:00Z'));
  assert.deepEqual([r.week_start, r.week_end], ['2026-12-14', '2026-12-20']);
});

test('falhas: leitura e alerta recusado viram eventos com o cliente', () => {
  const [f] = C.creditFailures([{ workspace_id: 'WS1', ref: 'balance:WS1', error_class: 'transient', error_code: 'timeout', error: 'x' }]);
  assert.match(f.execution.error.message, /GPTMAKER_API transient timeout - ws=WS1/);
  const alerts = [{ workspace_id: 'WS1', dedup_key: 'd1' }, { workspace_id: 'WS2', dedup_key: 'd2' }];
  const e = C.alertFailures(alerts, [{ ok: true }, { ok: false, error_code: 'no_recipients', error: 'sem' }]);
  assert.deepEqual(e.map((x) => x.workspace_id), ['WS2']);
  assert.equal(C.alertFailures(alerts, [{ error: { message: 'caiu' } }]).length, 2);
});

test('entrada: agendamento vale para todos; teste limita a um cliente', () => {
  assert.deepEqual(C.creditParams({ timestamp: 'x' }), { only_workspace: '' });
  assert.deepEqual(C.creditParams({ only_workspace: 'WS1' }), { only_workspace: 'WS1' });
});
