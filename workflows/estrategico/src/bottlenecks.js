// Detector de gargalos operacionais (automação 18, D-078). Funções puras: testadas em tests/workflows/bottlenecks.test.mjs e
// embutidas em GPTM | ESTRATEGICO | GARGALOS | INDICADORES (mask, sheets e decisions de core/src vêm antes).
//
// Os indicadores e o percentil vêm prontos de bottleneck-stats.sql. Regra confirmada (Grill): alerta acima do percentil 90 das
// últimas 4 semanas. Compara-se o valor típico do dia: comparar cada atendimento alertaria em 10% deles, sempre.

const bnFailure = typeof tenantFailure === 'function' ? tenantFailure : require('../../core/src/decisions.js').tenantFailure;

const BOTTLENECK_WHO = { workflow: 'GPTM | ESTRATEGICO | GARGALOS | INDICADORES', prefix: 'gargalos', label: 'GARGALOS' };
const BOTTLENECK = {
  min_items: 5, min_base: 30,            // valores no dia e nas 4 semanas, para o percentil dizer algo
  min_base_days: 10, min_transfers: 3,   // o mesmo para transferências, que se compara por dia
  recheck_days: 3, lines: 10,            // dias reavaliados (computador desligado, sincronização atrasada); linhas no alerta
};
// Tempo abaixo disto não vira alerta, mesmo acima do normal (minutos; padrões técnicos, em rules.bottlenecks.min_minutes).
const BOTTLENECK_FLOORS = { first_reply: 1, human_wait: 5, duration: 10 };
const METRICS = {
  human_wait: { alert: 'espera por uma pessoa', items: ['pedido', 'pedidos'], none: 'sem ninguém assumir', all: 'na maioria dos pedidos ninguém assumiu' },
  first_reply: { alert: 'primeira resposta', items: ['atendimento', 'atendimentos'], none: 'sem resposta', all: 'a maioria ficou sem resposta' },
  duration: { alert: 'duração do atendimento', items: ['atendimento', 'atendimentos'], none: '', all: '' },
  transfers: { alert: '', items: ['atendimento', 'atendimentos'], none: '', all: '' },
};
const SCOPES = ['total', 'agent', 'person', 'hour'];
const bnJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const bnNum = (v) => (v === null || v === undefined || v === '' ? null : Number(v)); // "Infinity" vira Infinity
const addDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function bottleneckFloors(rules) {
  const r = bnJson(rules), m = (r && typeof r === 'object' && r.min_minutes) || {};
  return Object.fromEntries(Object.entries(BOTTLENECK_FLOORS).map(([k, d]) => [k, typeof m[k] === 'number' && m[k] >= 0 && m[k] <= 10080 ? m[k] : d]));
}

const statsOf = (row) => (bnJson(row.stats) || []).map((s) => Object.assign({}, s, { value: bnNum(s.value), p90: bnNum(s.p90) }));
// O limite só existe com 4 semanas de dados e valores suficientes.
const hasLimit = (s) => s.covered === true && s.p90 !== null && s.base_n >= (s.metric === 'transfers' ? BOTTLENECK.min_base_days : BOTTLENECK.min_base);

function isBottleneck(s, floors) {
  if (!METRICS[s.metric] || !hasLimit(s) || s.n < BOTTLENECK.min_items || !(s.value > s.p90)) return false;
  return s.metric === 'transfers' ? Math.round(s.value * s.n) >= BOTTLENECK.min_transfers : s.value >= floors[s.metric] * 60;
}

const one = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
function timeText(seconds) {
  if (seconds === Infinity) return 'sem resposta';
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return seconds < 172800 ? `${one(seconds / 3600)} h` : `${one(seconds / 86400)} dias`;
}
const amount = (n, [s, p]) => `${n} ${n === 1 ? s : p}`;
const hourText = (h) => `Das ${Number(h)}h às ${Number(h) + 1}h`;
const shortName = (s) => String(s.name || 'sem nome').slice(0, 60);
const scopeText = (s) => (s.scope === 'agent' ? `Agente ${shortName(s)}` : s.scope === 'person' ? `Atendente ${shortName(s)}` : s.scope === 'hour' ? hourText(s.id) : 'Geral');

function bottleneckLine(s) {
  const m = METRICS[s.metric];
  if (s.metric === 'transfers') return `${scopeText(s)}: ${Math.round(s.value * s.n)} pedidos de pessoa em ${s.n} atendimentos (normal até ${one(s.p90 * s.n)})`;
  const value = s.value === Infinity ? m.all : `${m.alert} de ${timeText(s.value)}`;
  const none = s.unanswered > 0 ? `, ${s.unanswered} ${m.none}` : '';
  return `${scopeText(s)}: ${value} (normal até ${timeText(s.p90)}), ${amount(s.n, m.items)}${none}`;
}

// Do mais geral ao mais específico, e dentro disso pela ordem dos indicadores.
function bottlenecksOf(row) {
  const floors = bottleneckFloors(row.rules), order = Object.keys(METRICS);
  return statsOf(row).filter((s) => isBottleneck(s, floors))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || SCOPES.indexOf(a.scope) - SCOPES.indexOf(b.scope) || order.indexOf(a.metric) - order.indexOf(b.metric) || (a.id < b.id ? -1 : 1));
}

const dayText = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

// Um alerta por cliente e dia, com tudo que saiu do normal. dedup_key com o dia: nunca sai duas vezes.
function bottleneckAlerts(row) {
  const from = addDay(row.today, -BOTTLENECK.recheck_days), days = new Map();
  for (const s of bottlenecksOf(row)) if (s.day >= from) days.set(s.day, [...(days.get(s.day) || []), s]);
  return [...days].map(([day, found]) => {
    const lines = found.slice(0, BOTTLENECK.lines).map((s) => `- ${bottleneckLine(s)}`);
    if (found.length > BOTTLENECK.lines) lines.push(`- e mais ${found.length - BOTTLENECK.lines} na planilha`);
    return { workspace_id: row.workspace_id, source: 'a18:gargalo', dedup_key: day, found: found.length,
      text: `Atendimento acima do normal em ${dayText(day)} — ${String(row.name || row.workspace_id).slice(0, 80)}\n${lines.join('\n')}` };
  });
}

const minutes = (seconds) => (seconds === null || seconds === undefined ? null : seconds === Infinity ? 'sem resposta' : Math.round(seconds / 6) / 10);

// Uma linha por dia com atendimento na aba "Gargalos". O mesmo dia só é atualizado (resposta que chegou depois, por exemplo).
function bottleneckWrite(row) {
  const all = statsOf(row), found = bottlenecksOf(row);
  const rows = [...new Set(all.map((s) => s.day))].sort().map((day) => {
    const now = all.filter((s) => s.day === day), of = (metric, scope, id) => now.find((s) => s.metric === metric && s.scope === scope && s.id === id) || {};
    const value = (m) => of(m, 'total', ''), limit = (m) => (hasLimit(value(m)) ? value(m).p90 : null);
    const people = (list, max, text) => list.slice(0, max).map(text).join('\n');
    const waits = (scope) => now.filter((s) => s.metric === 'human_wait' && s.scope === scope).sort((a, b) => (a.value === b.value ? b.n - a.n : b.value > a.value ? 1 : -1));
    const agents = now.filter((s) => s.metric === 'transfers' && s.scope === 'agent').sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1));
    const wait = (s) => `${amount(s.n, METRICS.human_wait.items)}, ${s.value === Infinity ? METRICS.human_wait.none : `espera de ${timeText(s.value)}`}`;
    const agentText = (s) => {
      const reply = of('first_reply', 'agent', s.id), asked = Math.round(s.value * s.n);
      return `${shortName(s)}: ${amount(s.n, METRICS.transfers.items)}${reply.n ? `, 1ª resposta em ${timeText(reply.value)}` : ''}${asked ? `, ${amount(asked, ['pedido de pessoa', 'pedidos de pessoa'])}` : ''}`;
    };
    return {
      dia: day, atendimentos: value('transfers').n || 0, resposta: minutes(value('first_reply').value), resposta_limite: minutes(limit('first_reply')), sem_resposta: value('first_reply').unanswered || 0,
      pedidos: value('human_wait').n || 0, espera: minutes(value('human_wait').value), espera_limite: minutes(limit('human_wait')), sem_pessoa: value('human_wait').unanswered || 0,
      encerrados: value('duration').n || 0, duracao: minutes(value('duration').value), duracao_limite: minutes(limit('duration')),
      horarios: people(waits('hour'), 5, (s) => `${hourText(s.id)}: ${wait(s)}`), atendentes: people(waits('person').sort((a, b) => b.n - a.n), 20, (s) => `${shortName(s)}: ${wait(s)}`), agentes: people(agents, 20, agentText),
      acima: found.filter((s) => s.day === day).slice(0, 20).map(bottleneckLine).join('\n'),
    };
  });
  return { workspace_id: row.workspace_id, tab: 'bottlenecks', mode: 'write', rows };
}

const bottleneckFailure = (workspaceId, step, item, nowMs) => bnFailure(BOTTLENECK_WHO, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { BOTTLENECK, BOTTLENECK_FLOORS, BOTTLENECK_WHO, bottleneckFloors, isBottleneck, bottleneckLine, bottleneckAlerts, bottleneckWrite, bottleneckFailure, timeText };
}
