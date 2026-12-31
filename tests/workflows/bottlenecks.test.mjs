// Testes da automação 18 (workflows/estrategico/src/bottlenecks.js, D-078). Tipo: mock, dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { bottleneckFloors, isBottleneck, bottleneckLine, bottleneckAlerts, bottleneckWrite, bottleneckFailure, timeText } = require('../../workflows/estrategico/src/bottlenecks.js');
const { SHEET_TABS } = require('../../workflows/core/src/sheets.js');
const { normalizeMessages, messageRequests } = require('../../workflows/core/src/sync.js');

const FLOORS = bottleneckFloors(null);
const stat = (k) => Object.assign({ day: '2026-12-30', metric: 'human_wait', scope: 'total', id: '', name: null, n: 12, value: 2520, unanswered: 0, base_n: 200, p90: 900, covered: true }, k);
const raw = (k) => { const s = stat(k); return Object.assign(s, { value: String(s.value), p90: s.p90 === null ? null : String(s.p90) }); }; // como sai do banco
const row = (stats, k) => Object.assign({ workspace_id: 'WS1', name: 'Cliente Teste', today: '2026-12-31', rules: null, has_sheet: true, stats }, k);

test('acima do percentil 90 é gargalo; igual ou abaixo, não', () => {
  assert.equal(isBottleneck(stat({}), FLOORS), true);
  assert.equal(isBottleneck(stat({ value: 900 }), FLOORS), false);
  assert.equal(isBottleneck(stat({ value: 100 }), FLOORS), false);
});

test('sem 4 semanas de dados ou com poucos valores não há limite', () => {
  for (const k of [{ covered: false }, { p90: null }, { base_n: 29 }, { n: 4 }]) assert.equal(isBottleneck(stat(k), FLOORS), false, JSON.stringify(k));
  assert.equal(isBottleneck(stat({ base_n: 30, n: 5 }), FLOORS), true);
  assert.equal(isBottleneck(stat({ metric: 'outra' }), FLOORS), false);
});

test('tempo pequeno não vira alerta, e o piso é do cliente', () => {
  const quick = stat({ metric: 'first_reply', value: 9, p90: 4 });
  assert.equal(isBottleneck(quick, FLOORS), false, 'de 4 s para 9 s não é gargalo');
  assert.equal(isBottleneck(stat({ metric: 'first_reply', value: 60, p90: 4 }), FLOORS), true);
  assert.equal(isBottleneck(quick, bottleneckFloors('{"min_minutes":{"first_reply":0.1}}')), true);
  assert.deepEqual(bottleneckFloors({ min_minutes: { first_reply: -1, human_wait: '3', duration: 1e9 } }), { first_reply: 1, human_wait: 5, duration: 10 });
});

test('maioria sem resposta é gargalo, a não ser que isso já fosse comum', () => {
  assert.equal(isBottleneck(stat({ value: Infinity, unanswered: 7 }), FLOORS), true);
  assert.equal(isBottleneck(stat({ value: Infinity, p90: Infinity }), FLOORS), false);
  assert.match(bottleneckLine(stat({ value: Infinity, unanswered: 7 })), /^Geral: na maioria dos pedidos ninguém assumiu \(normal até 15 min\), 12 pedidos, 7 sem ninguém assumir$/);
});

test('transferências comparam a média do dia com os outros dias', () => {
  const t = (k) => stat(Object.assign({ metric: 'transfers', n: 10, value: 0.6, p90: 0.3, base_n: 24 }, k));
  assert.equal(isBottleneck(t({}), FLOORS), true);
  assert.equal(isBottleneck(t({ base_n: 9 }), FLOORS), false, 'menos de 10 dias comparáveis');
  assert.equal(isBottleneck(t({ value: 0.2, p90: 0.1 }), FLOORS), false, '2 pedidos no dia são ruído');
  assert.equal(isBottleneck(t({ value: 0.3 }), FLOORS), false);
  assert.equal(bottleneckLine(t({})), 'Geral: 6 pedidos de pessoa em 10 atendimentos (normal até 3)');
});

test('texto de cada recorte', () => {
  assert.equal(bottleneckLine(stat({ unanswered: 4 })), 'Geral: espera por uma pessoa de 42 min (normal até 15 min), 12 pedidos, 4 sem ninguém assumir');
  assert.equal(bottleneckLine(stat({ scope: 'agent', id: 'A', name: 'Suporte', metric: 'first_reply', value: 180, p90: 60, unanswered: 1 })),
    'Agente Suporte: primeira resposta de 3 min (normal até 60 s), 12 atendimentos, 1 sem resposta');
  assert.match(bottleneckLine(stat({ scope: 'person', id: 'U1', name: 'Ana' })), /^Atendente Ana: /);
  assert.match(bottleneckLine(stat({ scope: 'person', id: 'U1' })), /^Atendente sem nome: /);
  assert.match(bottleneckLine(stat({ scope: 'hour', id: '09' })), /^Das 9h às 10h: /);
  assert.deepEqual([0, 89, 90, 5399, 5400, 172799, 172800, Infinity].map(timeText), ['0 s', '89 s', '2 min', '90 min', '1,5 h', '48 h', '2 dias', 'sem resposta']);
});

test('um alerta por dia, do geral ao específico, só dos 3 últimos dias fechados', () => {
  const found = [raw({ scope: 'hour', id: '14' }), raw({ metric: 'first_reply', value: 600, p90: 60 }), raw({}), raw({ day: '2026-12-28' }), raw({ day: '2026-12-27' }), raw({ day: '2026-12-29', value: 10 })];
  const a = bottleneckAlerts(row(JSON.stringify(found)));
  assert.deepEqual(a.map((x) => [x.dedup_key, x.source, x.workspace_id, x.found]), [['2026-12-28', 'a18:gargalo', 'WS1', 1], ['2026-12-30', 'a18:gargalo', 'WS1', 3]]);
  assert.deepEqual(a[1].text.split('\n').map((l) => l.slice(0, 32)), ['Atendimento acima do normal em 3', '- Geral: espera por uma pessoa d', '- Geral: primeira resposta de 10', '- Das 14h às 15h: espera por uma']);
  assert.deepEqual(bottleneckAlerts(row([])), []);
  assert.deepEqual(bottleneckAlerts(row(null)), []);
});

test('alerta comprido é cortado com aviso', () => {
  const many = Array.from({ length: 14 }, (_, k) => raw({ scope: 'agent', id: `A${k}`, name: 'N'.repeat(400) }));
  const { text } = bottleneckAlerts(row(many))[0];
  assert.equal(text.split('\n').length, 12);
  assert.match(text, /- e mais 4 na planilha$/);
  assert.ok(text.length <= 2900);
});

test('linha do dia na planilha', () => {
  const w = bottleneckWrite(row([
    raw({ metric: 'transfers', n: 20, value: 0.6, p90: 0.7, base_n: 28 }), raw({ metric: 'first_reply', n: 19, value: 45, p90: 90, unanswered: 1 }), raw({ unanswered: 4 }), raw({ metric: 'duration', n: 15, value: 754, p90: 1200 }),
    raw({ scope: 'hour', id: '09', n: 2, value: 60 }), raw({ scope: 'hour', id: '16', n: 1, value: Infinity }), raw({ scope: 'hour', id: '14', n: 9, value: Infinity }), raw({ scope: 'person', id: 'U1', name: 'Ana', n: 3, value: 300, base_n: 5 }), raw({ scope: 'person', id: 'U2', name: 'Bia', n: 5, value: 30 }),
    raw({ metric: 'transfers', scope: 'agent', id: 'A2', name: 'Vendas', n: 5, value: 0, base_n: 28 }), raw({ metric: 'transfers', scope: 'agent', id: 'A1', name: 'Suporte', n: 15, value: 0.8, base_n: 28 }),
    raw({ metric: 'first_reply', scope: 'agent', id: 'A1', name: 'Suporte', value: 45 }),
  ]));
  assert.deepEqual([w.workspace_id, w.tab, w.mode, w.rows.length], ['WS1', 'bottlenecks', 'write', 1]);
  assert.deepEqual(w.rows[0], { dia: '2026-12-30', atendimentos: 20, resposta: 0.8, resposta_limite: 1.5, sem_resposta: 1, pedidos: 12, espera: 42, espera_limite: 15, sem_pessoa: 4,
    encerrados: 15, duracao: 12.6, duracao_limite: 20,
    horarios: 'Das 14h às 15h: 9 pedidos, sem ninguém assumir\nDas 16h às 17h: 1 pedido, sem ninguém assumir\nDas 9h às 10h: 2 pedidos, espera de 60 s',
    atendentes: 'Bia: 5 pedidos, espera de 30 s\nAna: 3 pedidos, espera de 5 min',
    agentes: 'Suporte: 15 atendimentos, 1ª resposta em 45 s, 12 pedidos de pessoa\nVendas: 5 atendimentos',
    acima: 'Geral: espera por uma pessoa de 42 min (normal até 15 min), 12 pedidos, 4 sem ninguém assumir\nDas 14h às 15h: na maioria dos pedidos ninguém assumiu (normal até 15 min), 9 pedidos' });
  assert.deepEqual(Object.keys(w.rows[0]).sort(), SHEET_TABS.bottlenecks.columns.map((c) => c.key).sort(), 'as colunas da aba são as da linha');
});

test('sem 4 semanas a linha sai sem limite; dia só com pedidos também aparece', () => {
  const [a, b] = bottleneckWrite(row([raw({ day: '2026-12-29', covered: false, value: Infinity, unanswered: 1, n: 1 }), raw({ metric: 'duration', base_n: 10 })])).rows;
  assert.deepEqual([a.dia, a.atendimentos, a.resposta, a.pedidos, a.espera, a.espera_limite, a.acima], ['2026-12-29', 0, null, 1, 'sem resposta', null, '']);
  assert.deepEqual([b.dia, b.duracao, b.duracao_limite], ['2026-12-30', 42, null]);
  assert.deepEqual(bottleneckWrite(row([])).rows, []);
});

test('falha vira evento do tratamento de erros', () => {
  const f = bottleneckFailure('WS1', 'Pedir alerta', { error: 'config_missing' }, Date.parse('2026-12-31T11:50:00Z'));
  assert.equal(f.workflow.name, 'GPTM | ESTRATEGICO | GARGALOS | INDICADORES');
  assert.match(f.execution.error.message, /GARGALOS - ws=WS1: Pedir alerta: config_missing/);
});

test('sincronização guarda o tipo da notificação e o nome de quem atende', () => {
  const reqs = messageRequests('WS1', [{ chat_id: 'C1', synced_through_ms: 5, messages_synced_ms: null }], {});
  const m = (k) => Object.assign({ id: 'M1', role: 'system', type: 'NOTIFICATION', time: 1, sequence: 1 }, k);
  const [a, b, c, d] = normalizeMessages(reqs, [{ ref: 'C1', ok: true, ended_by: 'stop_when', data: [m({ conversationNotificationType: 'TRANSFER_QUEUE', userName: 'Sem ID' }),
    m({ id: 'M2', conversationNotificationType: 'START_INTERACTION_HUMAN', userId: 'U1', userName: '  Ana Teste ' }), m({ id: 'M3', conversationNotificationType: 'texto livre', userId: 'U1', userName: ' ' }), m({ id: 'M4' })] }]).messages;
  assert.deepEqual([a.notification_type, a.human_user_name], ['TRANSFER_QUEUE', null]);
  assert.deepEqual([b.notification_type, b.human_user_id, b.human_user_name], ['START_INTERACTION_HUMAN', 'U1', 'Ana Teste']);
  assert.deepEqual([c.notification_type, c.human_user_name], [null, null]);
  assert.deepEqual([d.notification_type, d.human_user_name], [null, null]);
});
