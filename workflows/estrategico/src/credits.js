// Automação 14 — controle de consumo de créditos (D-067). Funções puras: testadas em tests/workflows/credits.test.mjs
// e embutidas em GPTM | ESTRATEGICO | CREDITOS | COLETA e RELATORIO pelo workflows/tools/build.py.
//
// Fonte: GET /v2/workspace/{id}/credits (saldo) e GET /v2/agent/{id}/credits-spent?year&month (consumo por dia e modelo).
// O dia da API segue o horário de Brasília (inferido por teste em 2026-12-22). Só dias fechados são avaliados.
// Regra confirmada (Grill): anomalia = consumo do dia > 2× a mediana dos 14 dias anteriores.

const DAY_MS = 86400000;
const CREDIT_DEFAULTS = {
  anomaly_factor: 2, median_window_days: 14,
  // Evitam alerta sem sentido em consumo pequeno ou sem histórico (padrões técnicos, configuráveis por cliente).
  min_daily_credits: 50, min_history_days: 7,
};
const API_TIMEZONE = 'America/Sao_Paulo'; // fuso do campo "day" da API, igual para todos os clientes
const BALANCE_STALE_MS = 2 * DAY_MS;
const RECHECK_DAYS = 3;      // dias fechados reavaliados a cada coleta (cobre falha de leitura ou n8n parado)
const REREAD_DAYS = 5;       // consumo relido para trás desde a última coleta
const MAX_MONTHS = 13;
const ID = /^[A-Za-z0-9]{1,64}$/;
const MODEL = /^[A-Za-z0-9_.:\-]{1,80}$/;

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function parse(v, fallback) {
  if (typeof v !== 'string') return v ?? fallback;
  try { return JSON.parse(v); } catch (e) { return fallback; }
}
function within(v, def, min, max) {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : def;
}

function creditRules(config) {
  const c = isObject(config) ? config : {};
  const d = CREDIT_DEFAULTS;
  const window = Math.floor(within(c.median_window_days, d.median_window_days, 7, 30));
  return {
    anomaly_factor: within(c.anomaly_factor, d.anomaly_factor, 1, 100), median_window_days: window,
    min_daily_credits: within(c.min_daily_credits, d.min_daily_credits, 0, 1e9),
    min_history_days: Math.min(window, Math.floor(within(c.min_history_days, d.min_history_days, 1, 30))),
  };
}

// 'AAAA-MM-DD' de um instante no fuso da API; aritmética de dias em UTC (sem horário de verão).
function dayOf(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: API_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}
function addDays(day, n) { return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS); }

function monthsFrom(startDay, endDay) {
  const out = [];
  let [y, m] = startDay.split('-').map(Number);
  const [ey, em] = endDay.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push({ year: y, month: m });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out.slice(-MAX_MONTHS);
}

// tenants: linhas de credits-tenants.sql. Uma leitura de saldo por cliente e uma de consumo por agente e mês.
function planReads(tenants, nowMs) {
  const reads = [];
  for (const t of tenants || []) {
    if (!t || typeof t.workspace_id !== 'string' || !ID.test(t.workspace_id)) continue;
    const today = dayOf(nowMs);
    const base = { workspace_id: t.workspace_id, method: 'GET', return_errors: true };
    reads.push(Object.assign({ ref: `balance:${t.workspace_id}`, kind: 'balance', path: `/v2/workspace/${t.workspace_id}/credits` }, base));
    const importDays = Math.floor(within(Number(t.history_import_days), 90, 1, 365));
    for (const a of parse(t.agents, [])) {
      if (!isObject(a) || typeof a.agent_id !== 'string' || !ID.test(a.agent_id)) continue;
      const last = typeof a.last_fetched_day === 'string' ? addDays(a.last_fetched_day, -REREAD_DAYS) : addDays(today, -importDays);
      for (const { year, month } of monthsFrom(last, today)) {
        reads.push(Object.assign({ ref: `usage:${a.agent_id}:${year}-${month}`, kind: 'usage', agent_id: a.agent_id, year, month,
          path: `/v2/agent/${a.agent_id}/credits-spent`, query: { year, month } }, base));
      }
    }
  }
  return reads;
}

function readError(read, r) {
  const e = r && r.error;
  const text = typeof e === 'string' ? e : (e && typeof e.message === 'string' ? e.message : 'sem resultado');
  return { workspace_id: read.workspace_id, ref: read.ref, error_class: (r && r.error_class) || 'transient', error_code: (r && r.error_code) || 'no_result', error: text.slice(0, 300) };
}

// Consumo de uma leitura; null se a resposta não tiver o formato conhecido (resposta inesperada é erro, não dado).
function usageRows(read, data) {
  if (!isObject(data) || !Array.isArray(data.data)) return null;
  const sum = new Map();
  for (const x of data.data) {
    if (!isObject(x) || !Number.isInteger(x.day) || !Number.isFinite(x.credits) || x.credits < 0 || x.year !== read.year || x.month !== read.month) return null;
    const day = `${x.year}-${String(x.month).padStart(2, '0')}-${String(x.day).padStart(2, '0')}`;
    if (Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || addDays(day, 0) !== day) return null;
    const model = typeof x.model === 'string' && MODEL.test(x.model) ? x.model : 'UNKNOWN';
    const key = `${day}|${model}`;
    const row = sum.get(key) || { workspace_id: read.workspace_id, agent_id: read.agent_id, day, model, credits: 0 };
    row.credits += x.credits;
    sum.set(key, row);
  }
  return [...sum.values()];
}

// reads: planReads; results: saídas do cliente CORE, casadas por ref (nunca pela posição).
function normalizeReads(reads, results) {
  const byRef = new Map();
  for (const r of results || []) if (r && typeof r.ref === 'string') byRef.set(r.ref, r);
  const out = { balances: [], usages: [], failures: [] };
  // Tudo ou nada por agente: se um mês falhar, nada dele é gravado e a próxima coleta relê o mesmo período (sem buraco no histórico).
  const broken = new Set();
  const fail = (read, f) => { out.failures.push(f); if (read.kind === 'usage') broken.add(`${read.workspace_id}|${read.agent_id}`); };
  for (const read of reads) {
    const r = byRef.get(read.ref);
    if (!r || r.ok !== true) { fail(read, readError(read, r)); continue; }
    const invalid = () => fail(read, readError(read, { error_class: 'permanent', error_code: 'unexpected_response', error: 'resposta fora do formato conhecido' }));
    if (read.kind === 'balance') {
      if (!isObject(r.data) || !('credits' in r.data)) { invalid(); continue; }
      // Saldo que não é inteiro >= 0 (ex.: plano sem limite) fica nulo: sem projeção.
      out.balances.push({ workspace_id: read.workspace_id, credits: Number.isInteger(r.data.credits) && r.data.credits >= 0 ? r.data.credits : null,
        plan_status: typeof r.data.status === 'string' ? r.data.status.slice(0, 40) : null });
    } else {
      const rows = usageRows(read, r.data);
      if (rows === null) { invalid(); continue; }
      out.usages.push(...rows);
    }
  }
  out.usages = out.usages.filter((u) => !broken.has(`${u.workspace_id}|${u.agent_id}`));
  return out;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// row: linha de credits-series.sql. Soma por dia, por agente e no total do cliente (dia sem linha = 0).
function seriesOf(row) {
  const total = { scope: 'total', name: 'Total', days: {}, first_day: null };
  const agents = new Map();
  for (const u of parse(row.usages, [])) {
    if (!agents.has(u.agent_id)) agents.set(u.agent_id, { scope: u.agent_id, name: u.agent_name || u.agent_id, days: {}, first_day: null });
    for (const s of [total, agents.get(u.agent_id)]) s.days[u.day] = (s.days[u.day] || 0) + Number(u.credits);
  }
  for (const f of parse(row.first_days, [])) {
    if (agents.has(f.agent_id)) agents.get(f.agent_id).first_day = f.day;
    if (total.first_day === null || f.day < total.first_day) total.first_day = f.day;
  }
  return [total, ...agents.values()];
}

// Consumo dos dias anteriores a `day`, sem passar do primeiro consumo conhecido.
function previousDays(series, day, count) {
  if (!series.first_day) return [];
  const n = Math.min(count, daysBetween(series.first_day, day));
  return Array.from({ length: Math.max(n, 0) }, (_, i) => series.days[addDays(day, -(i + 1))] || 0);
}

function checkDay(series, day, rules) {
  const before = previousDays(series, day, rules.median_window_days);
  if (before.length < rules.min_history_days) return null;
  const credits = series.days[day] || 0;
  const base = median(before);
  if (credits < rules.min_daily_credits || credits <= rules.anomaly_factor * base) return null;
  return { scope: series.scope, name: series.name, day, credits, median: base };
}

// Projeção = saldo ÷ média diária dos últimos 14 dias fechados. Só com saldo finito e histórico mínimo.
function projection(row, total, nowMs, rules) {
  const today = dayOf(nowMs);
  const balance = row.balance === null || row.balance === undefined ? null : Number(row.balance);
  if (balance === null || !Number.isFinite(balance)) return null;
  // Saldo antigo (coleta parada) daria projeção errada.
  if (!(nowMs - Date.parse(row.balance_at) <= BALANCE_STALE_MS)) return null;
  const before = previousDays(total, today, rules.median_window_days);
  if (before.length < rules.min_history_days) return { balance, daily_average: null, days_left: null, runs_out_on: null };
  const avg = before.reduce((a, b) => a + b, 0) / before.length;
  if (avg <= 0) return { balance, daily_average: 0, days_left: null, runs_out_on: null };
  const left = Math.floor(balance / avg);
  return { balance, daily_average: Math.round(avg * 10) / 10, days_left: left, runs_out_on: left <= 3650 ? addDays(today, left) : null };
}

const fmtDay = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const fmtNum = (n) => String(Math.round(n * 10) / 10).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))(?<!,\d*)/g, '.');

// Um alerta por cliente e dia, com o total e os agentes fora do padrão. dedup_key com o dia: nunca sai duas vezes.
function anomalyAlerts(rows, nowMs) {
  const out = [];
  for (const row of rows || []) {
    if (!row || !row.workspace_id) continue;
    const rules = creditRules(parse(row.credit_rules, null));
    const today = dayOf(nowMs);
    const all = seriesOf(row);
    const proj = projection(row, all[0], nowMs, rules);
    for (let i = RECHECK_DAYS; i >= 1; i -= 1) {
      const day = addDays(today, -i);
      const found = all.map((s) => checkDay(s, day, rules)).filter(Boolean);
      if (!found.length) continue;
      const lines = found.map((f) => `- ${f.scope === 'total' ? 'Total do workspace' : `Agente ${String(f.name).slice(0, 60)}`}: ${fmtNum(f.credits)} créditos (mediana dos dias anteriores: ${fmtNum(f.median)})`);
      const tail = proj && proj.days_left !== null ? `\nSaldo: ${fmtNum(proj.balance)} créditos, cerca de ${fmtNum(proj.days_left)} dias no ritmo atual.` : '';
      out.push({ workspace_id: row.workspace_id, source: 'a14:anomalia', dedup_key: day, anomalies: found,
        text: `Consumo de créditos fora do padrão em ${fmtDay(day)} — ${String(row.name || row.workspace_id).slice(0, 80)}\n${lines.join('\n')}${tail}`.slice(0, 2900) });
    }
  }
  return out;
}

function topBy(usages, key, label) {
  const m = new Map();
  for (const u of usages) {
    const k = u[key];
    const r = m.get(k) || { id: k, name: (label && u[label]) || k, credits: 0 };
    r.credits += Number(u.credits);
    m.set(k, r);
  }
  return [...m.values()].filter((r) => r.credits > 0).sort((a, b) => b.credits - a.credits || (a.id < b.id ? -1 : 1));
}

// Relatório da última semana fechada (segunda a domingo) de um cliente.
function weeklyReport(row, nowMs) {
  const rules = creditRules(parse(row.credit_rules, null));
  const today = dayOf(nowMs);
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // segunda = 0
  const start = addDays(today, -weekday - 7);
  const end = addDays(start, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const all = seriesOf(row);
  const [total] = all;
  const sum = (list) => list.reduce((a, d) => a + (total.days[d] || 0), 0);
  const credits = sum(days);
  const previous = sum(days.map((d) => addDays(d, -7)));
  // Semana anterior só é comparável se já havia consumo conhecido antes dela começar.
  const comparable = total.first_day !== null && total.first_day <= addDays(start, -7);
  const usages = parse(row.usages, []).filter((u) => u.day >= start && u.day <= end);
  return {
    workspace_id: row.workspace_id, name: row.name, week_start: start, week_end: end, credits,
    previous_credits: comparable ? previous : null, change_pct: comparable && previous > 0 ? Math.round(((credits - previous) / previous) * 100) : null,
    by_day: days.map((d) => ({ day: d, credits: total.days[d] || 0 })), by_agent: topBy(usages, 'agent_id', 'agent_name'), by_model: topBy(usages, 'model'),
    anomalies: days.flatMap((d) => all.map((s) => checkDay(s, d, rules)).filter(Boolean)),
    projection: projection(row, total, nowMs, rules), balance_at: row.balance_at ?? null, plan_status: row.plan_status ?? null,
  };
}

// Falhas de leitura para GPTM | CORE | ERROS | TRATAMENTO.
function creditFailures(failures) {
  return (failures || []).map((f) => ({
    workspace_id: f.workspace_id, workflow: { name: 'GPTM | ESTRATEGICO | CREDITOS | COLETA' },
    execution: { id: `credits:${f.ref}`, lastNodeExecuted: 'Ler API',
      error: { message: `GPTMAKER_API ${f.error_class} ${f.error_code} - ws=${f.workspace_id}: ${f.ref}: ${f.error}` } },
  }));
}

// Pedido de alerta recusado (sem destinatário, sem configuração) não pode sumir em silêncio.
function alertFailures(alerts, results) {
  return alerts.map((a, i) => [a, (results || [])[i]]).filter(([, r]) => !r || r.ok !== true).map(([a, r]) => ({
    workspace_id: a.workspace_id, workflow: { name: 'GPTM | ESTRATEGICO | CREDITOS | COLETA' },
    execution: { id: `credits:alert:${a.dedup_key}`, lastNodeExecuted: 'Pedir alerta',
      error: { message: `ALERTA permanent ${(r && r.error_code) || 'no_result'} - ws=${a.workspace_id}: anomalia de ${a.dedup_key} sem alerta: ${String((r && (r.error && r.error.message || r.error)) || 'sem resultado').slice(0, 200)}` } },
  }));
}

// Entrada dos workflows: agendamento (tudo, agora) ou teste ({only_workspace}).
function creditParams(input) {
  const ws = isObject(input) && typeof input.only_workspace === 'string' && ID.test(input.only_workspace) ? input.only_workspace : '';
  return { only_workspace: ws };
}

if (typeof module !== 'undefined') {
  module.exports = { CREDIT_DEFAULTS, creditRules, dayOf, addDays, monthsFrom, planReads, normalizeReads, median, seriesOf, checkDay, projection,
    anomalyAlerts, weeklyReport, creditFailures, alertFailures, creditParams, fmtNum };
}
