// Testes (mock) das ações externas: workflows/core/src/actions.js.
// Uso: node --test tests/workflows/actions.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const A = require('../../workflows/core/src/actions.js');

const CONFIG = { shadow_mode: true, alerts: { provider: 'gptmaker', channel_id: 'CHALERTA1',
  recipients: ['5511900000001', { phone: '+55 (11) 90000-0003' }], shadow_recipients: [{ phone: '55 11 90000-0002' }, '5511900000002'] } };
const REQ = { workspace_id: 'WS1', source: 'core:teste', dedup_key: 'anomalia:2026-12-21', text: 'Consumo de créditos 3x acima da mediana. Contato: fulano@exemplo.com' };

test('alerta em modo sombra vai só aos destinatários de sombra, com prefixo e sem duplicar telefone', () => {
  const r = A.alertActions(REQ, CONFIG);
  assert.equal(r.ok, true);
  assert.equal(r.shadow_mode, true);
  assert.equal(r.actions.length, 1);
  const a = r.actions[0];
  assert.equal(a.action_type, 'alert');
  assert.equal(a.requires_approval, false);
  assert.equal(a.idempotency_key, `alert:core:teste:anomalia:2026-12-21:${A.phoneTag('5511900000002')}`);
  assert.ok(!a.idempotency_key.includes('5511900000002'), 'telefone não aparece na chave');
  assert.match(A.phoneTag('5511900000002'), /^[a-f0-9]{8}$/);
  assert.notEqual(A.phoneTag('5511900000002'), A.phoneTag('5511900000001'));
  assert.deepEqual(a.payload, { method: 'POST', path: '/v2/channel/CHALERTA1/start-conversation',
    body: { phone: '5511900000002', message: A.ALERT_PREFIX_SHADOW + REQ.text } });
  assert.ok(!a.summary.includes('fulano@exemplo.com'));
  assert.ok(a.idempotency_key.length <= 200);
  assert.equal(A.alertActions(REQ, JSON.stringify(CONFIG)).ok, true);
});

test('fora do modo sombra vai a recipients, sem prefixo', () => {
  const r = A.alertActions(REQ, { ...CONFIG, shadow_mode: false });
  assert.deepEqual(r.actions.map((a) => a.payload.body.phone), ['5511900000001', '5511900000003']);
  assert.equal(r.actions[0].payload.body.message, REQ.text);
});

test('alerta recusado sem configuração, destinatário, canal ou com entrada inválida', () => {
  const code = (req, cfg) => A.alertActions(req, cfg).error_code;
  assert.equal(code(REQ, null), 'config_missing');
  assert.equal(code(REQ, { ...CONFIG, alerts: { ...CONFIG.alerts, shadow_recipients: [] } }), 'no_recipients');
  assert.equal(code(REQ, { ...CONFIG, alerts: { ...CONFIG.alerts, shadow_recipients: ['123'] } }), 'no_recipients');
  assert.equal(code(REQ, { ...CONFIG, alerts: { ...CONFIG.alerts, provider: 'waha' } }), 'provider_not_supported');
  assert.equal(code(REQ, { ...CONFIG, alerts: { ...CONFIG.alerts, channel_id: '../x' } }), 'config_invalid');
  assert.equal(code({ ...REQ, source: 'Core Teste' }, CONFIG), 'invalid_input');
  assert.equal(code({ ...REQ, dedup_key: 'a b' }, CONFIG), 'invalid_input');
  assert.equal(code({ ...REQ, dedup_key: 'x'.repeat(101) }, CONFIG), 'invalid_input');
  assert.equal(code({ ...REQ, text: '  ' }, CONFIG), 'invalid_input');
  assert.equal(code({ ...REQ, text: 'x'.repeat(3001) }, CONFIG), 'invalid_input');
  assert.equal(code({ ...REQ, workspace_id: '' }, CONFIG), 'invalid_input');
  assert.equal(A.alertActions(REQ, CONFIG).error_code, undefined);
});

test('mensagem a chat sempre exige aprovação', () => {
  const r = A.messageAction({ workspace_id: 'WS1', source: 'a2:recuperador', idempotency_key: 'opp:9:tentativa:1', chat_id: 'CHAT-1', message: 'Olá!' });
  assert.equal(r.ok, true);
  assert.equal(r.actions[0].requires_approval, true);
  assert.equal(r.actions[0].idempotency_key, 'msg:opp:9:tentativa:1');
  assert.deepEqual(r.actions[0].payload, { method: 'POST', path: '/v2/chat/CHAT-1/send-message', body: { message: 'Olá!' } });
  assert.equal(A.messageAction({ workspace_id: 'WS1', source: 'a2', idempotency_key: 'k', chat_id: '../x', message: 'a' }).error_code, 'invalid_input');
});

test('decisões da planilha: só linhas completas viram decisão; o resto vira problema', () => {
  const rows = [
    { action_id: '10', codigo: 'ABCDEF12', decisao: 'Aprovar', responsavel: 'Gabriel', observacao: 'ok' },
    { action_id: 11, codigo: 'abcdef13', decisao: 'rejeitar', responsavel: 'Gabriel' },
    { action_id: 12, codigo: 'abcdef14', decisao: '', responsavel: '' },
    { action_id: 13, codigo: 'abcdef15', decisao: 'APROVAR', responsavel: '' },
    { action_id: 14, codigo: 'xyz', decisao: 'APROVAR', responsavel: 'G' },
    { action_id: 'x', codigo: 'abcdef16', decisao: 'APROVAR', responsavel: 'G' },
    { action_id: 15, codigo: 'abcdef17', decisao: 'talvez', responsavel: 'G' },
    { action_id: 10, codigo: 'abcdef12', decisao: 'APROVAR', responsavel: 'G' },
    { action_id: 16, codigo: 'abcdef18', decisao: 'Aprovado', responsavel: 'G' },
    { action_id: 17, codigo: 'abcdef19', decisao: 'APROVAR', responsavel: 'policy:alert' },
  ];
  const { decisions, problems } = A.parseDecisions(rows, 'WS1');
  assert.deepEqual(decisions.map((d) => [d.action_id, d.decision, d.check]), [[10, 'approve', 'abcdef12'], [11, 'reject', 'abcdef13'], [16, 'approve', 'abcdef18']]);
  assert.equal(decisions[0].workspace_id, 'WS1');
  assert.equal(problems.length, 6);
});

test('pedido ao cliente leva só o id da ação', () => {
  assert.deepEqual(A.executionRequest({ action_id: '7', workspace_id: 'WS1', claim_token: 'tok' }),
    { workspace_id: 'WS1', action_id: 7, claim_token: 'tok', return_errors: true, ref: 'action:7', timeout_ms: 30000 });
});

test('desfecho: executada, recusada (failed) e incerta (nunca repete sozinha)', () => {
  const a = { action_id: 7 };
  const ok = A.executionOutcome(a, { ok: true, status: 200, data: { success: true, messageId: 'M1', phone: '5511900000002' } });
  assert.deepEqual(ok, { action_id: 7, outcome: 'executed', result: { status: 200, success: true, messageId: 'M1' }, error: null });
  for (const code of ['write_not_allowed', 'action_not_ready', 'credential_unknown', 'http_error', 'api_reported_failure']) {
    assert.equal(A.executionOutcome(a, { ok: false, error_code: code, error: 'x' }).outcome, 'failed', code);
  }
  assert.equal(A.executionOutcome(a, { ok: false, error_code: 'transient_exhausted', error: 'timeout', status: null }).outcome, 'uncertain');
  assert.equal(A.executionOutcome(a, { ok: false, error_code: 'transient_exhausted', error: 'HTTP 503', status: 503 }).outcome, 'uncertain');
  assert.equal(A.executionOutcome(a, { ok: false, error_code: 'transient_exhausted', error: 'HTTP 429', status: 429 }).outcome, 'failed', '429: não foi feita');
  assert.equal(A.executionOutcome(a, { error: { message: 'subworkflow caiu' } }).outcome, 'uncertain');
  assert.equal(A.executionOutcome(a, null).outcome, 'uncertain');
  assert.ok(!A.executionOutcome(a, { ok: false, error_code: 'http_error', error: 'tel 5511900000002' }).error.includes('5511900000002'));
});

test('eventos de falha no formato do tratamento de erros, mascarados', () => {
  const ev = A.actionFailureEvents(JSON.stringify([{ action_id: 3, workspace_id: 'WS1', action_type: 'alert', outcome: 'uncertain', error: 'fone 5511900000002' }]));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].workspace_id, 'WS1');
  assert.equal(ev[0].workflow.name, 'GPTM | CORE | ACAO | EXECUTOR');
  assert.equal(ev[0].execution.id, 'action:3');
  assert.ok(!ev[0].execution.error.message.includes('5511900000002'));
  assert.deepEqual(A.actionFailureEvents('x'), []);
});
