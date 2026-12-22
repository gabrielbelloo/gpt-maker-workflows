// Testes unitários (mock) da lógica de ingestão e normalização de webhooks.
// Uso: node --test tests/workflows/webhook.test.mjs   (fixtures fictícias e amostras reais anonimizadas)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { prepareInbound, inboundResponse, normalizeEvents, safeHeaders, toIso, sqlJson, refusalOf, deepClean, perEvent, batchSummary, isInternalMessage, WEBHOOK_EVENTS } = require('../../workflows/core/src/webhook.js');
const fx = (p) => JSON.parse(readFileSync(new URL(`../fixtures/webhooks/${p}`, import.meta.url), 'utf8'));
const SECRET = 'segredo-de-teste-ficticio-0123456789abcdef';
const AG = 'AGWEBHOOKTESTE00000000000000000A';

test('recusa segredo malformado e evento desconhecido sem gravar', () => {
  assert.deepEqual(prepareInbound({ secret: 'curto', event: 'onNewMessage', body: {} }), { ok: false, http: 404, reason: 'invalid_secret' });
  assert.deepEqual(prepareInbound({ secret: SECRET + '/../x', event: 'onNewMessage', body: {} }).reason, 'invalid_secret');
  assert.deepEqual(prepareInbound({ secret: SECRET, event: 'onCreateEvent', body: {} }), { ok: false, http: 404, reason: 'unknown_event' });
  assert.equal(inboundResponse({ ok: false, http: 404 }, null).http, 404);
});

test('prepara cada evento de referência com agente e chave nativa', () => {
  const cases = [
    ['onNewMessage', 'onNewMessage/001.json', 'msg:MSG-FX-001'],
    ['onFirstInteraction', 'onFirstInteraction/001.json', 'onFirstInteraction:INT-FX-001'],
    ['onStartInteraction', 'onStartInteraction/001.json', 'onStartInteraction:INT-FX-001'],
    ['onFinishInteraction', 'onFinishInteraction/001.json', 'onFinishInteraction:INT-FX-001'],
    ['onTransfer', 'onTransfer/001.json', null],
    ['onLackKnowLedge', 'onLackKnowLedge/001.json', null],
  ];
  for (const [event, file, key] of cases) {
    const p = prepareInbound({ secret: SECRET, event, body: fx(file), headers: { 'Content-Type': 'application/json' } });
    assert.equal(p.ok, true, event);
    assert.equal(p.contract_error, null, event);
    assert.equal(p.agent_id, AG, event);
    assert.equal(p.native_key, key, event);
  }
  assert.equal(prepareInbound({ secret: SECRET, event: 'onFinishInteraction', body: fx('onFinishInteraction/001.json') }).workspace_hint, 'WSWEBHOOKTESTE');
});

test('contrato fora do esperado é gravado como rejeitado (não perdido)', () => {
  assert.equal(prepareInbound({ secret: SECRET, event: 'onNewMessage', body: { messageId: 'x' } }).contract_error, 'agent_missing');
  const arr = prepareInbound({ secret: SECRET, event: 'onNewMessage', body: [1, 2] });
  assert.equal(arr.contract_error, 'body_not_object');
  const big = prepareInbound({ secret: SECRET, event: 'onNewMessage', body: { assistantId: AG, message: 'x'.repeat(600000) } });
  assert.equal(big.contract_error, 'payload_too_large');
  assert.ok(big.payload.length < 100);
});

test('cabeçalhos: valor só da lista permitida; dos demais só o nome', () => {
  const h = safeHeaders({ Authorization: 'Bearer abc', 'X-Signature': 'sig', Cookie: 'c', 'User-Agent': 'GPTMaker',
    'X-Forwarded-For': '203.0.113.9', 'X-Original-URL': '/webhook/gptm/segredo/onNewMessage' });
  assert.deepEqual(h, { values: { 'user-agent': 'GPTMaker' }, names: ['authorization', 'cookie', 'x-forwarded-for', 'x-original-url', 'x-signature'] });
  assert.ok(!JSON.stringify(h).includes('segredo') && !JSON.stringify(h).includes('203.0.113.9'));
});

test('resposta HTTP conforme o resultado do registro', () => {
  const ok = { ok: true };
  assert.deepEqual(inboundResponse(ok, null), { http: 404, body: { ok: false } });
  assert.deepEqual(inboundResponse(ok, { workspace_id: 'W', status: 'pending', duplicate: false }), { http: 200, body: { ok: true, duplicate: false } });
  assert.deepEqual(inboundResponse(ok, { workspace_id: 'W', status: 'processed', duplicate: true }), { http: 200, body: { ok: true, duplicate: true } });
  assert.equal(inboundResponse(ok, { workspace_id: 'W', status: 'rejected', error: 'agent_not_registered' }).http, 403);
  assert.equal(inboundResponse(ok, { workspace_id: 'W', status: 'rejected', error: 'workspace_mismatch' }).http, 403);
  assert.equal(inboundResponse(ok, { workspace_id: 'W', status: 'rejected', error: 'agent_missing' }).http, 400);
});

test('caracteres que o jsonb rejeita são limpos em chaves e valores', () => {
  assert.equal(sqlJson({ a: 'x\u0000y', b: ['\u0000'] }), '{"a":"xy","b":[""]}');
  assert.equal(sqlJson({ t: 'barra literal \\u0000 fica' }), JSON.stringify({ t: 'barra literal \\u0000 fica' }));
  assert.deepEqual(deepClean({ ['k\u0000']: 'a\uD800b', ok: '😀' }), { k: 'a\uFFFDb', ok: '😀' });
  const p = prepareInbound({ secret: SECRET, event: 'onNewMessage', body: { assistantId: AG, message: 'oi\u0000\uDC00' } });
  assert.equal(JSON.parse(p.payload).message, 'oi\uFFFD');
  assert.deepEqual(refusalOf({ ok: false, reason: 'unknown_event' }, '<script>'), { reason: 'unknown_event', event: 'desconhecido' });
  assert.deepEqual(refusalOf({ ok: true }, 'onNewMessage'), { reason: 'invalid_secret', event: 'onNewMessage' });
});

test('datas: epoch ms, epoch s, ISO; inválidas viram nulo', () => {
  assert.equal(toIso(1797600000000), new Date(1797600000000).toISOString());
  assert.equal(toIso('1797600000'), new Date(1797600000000).toISOString());
  assert.equal(toIso('2026-12-18T10:00:05.000Z'), '2026-12-18T10:00:05.000Z');
  assert.equal(toIso('ontem'), null);
  assert.equal(toIso(1797600000000000), null, 'microssegundos (fora de 2000-2100) não viram data absurda');
  assert.equal(toIso(5), null);
  assert.equal(toIso(null), null);
});

test('normaliza mensagens com origem do anúncio e mídia', () => {
  const ev = (id, type, file) => ({ id, workspace_id: 'W1', event_type: type, payload: fx(file), received_at: '2026-12-18T12:00:00Z' });
  const n = normalizeEvents([ev(1, 'onNewMessage', 'onNewMessage/001.json'), ev(2, 'onNewMessage', 'onNewMessage/002.json')]);
  assert.equal(n.messages.length, 2);
  const [m1, m2] = n.messages;
  assert.deepEqual([m1.message_id, m1.context_id, m1.agent_id, m1.role, m1.from_ad], ['MSG-FX-001', 'CTX-FX-001', AG, 'user', true]);
  assert.equal(m1.referral.source_id, 'AD-FX-1');
  assert.equal(m1.sent_at, new Date(1797600000000).toISOString());
  assert.equal(m1.media, null);
  assert.equal(m1.workspace_id, 'W1');
  assert.deepEqual(m2.media, { images: ['https://exemplo.invalid/img.png'] });
  assert.equal(m2.from_ad, false);
  assert.equal(m2.sent_at, '2026-12-18T10:00:05.000Z');
  assert.ok(!JSON.stringify(n.messages).includes('5511900000000'), 'telefone não vai para a mensagem normalizada');
});

test('normaliza eventos de atendimento sem dados de contato', () => {
  const ev = (id, type, file) => ({ id, event_type: type, payload: fx(file), received_at: '2026-12-18T12:00:00Z' });
  const n = normalizeEvents([ev(3, 'onFirstInteraction', 'onFirstInteraction/001.json'), ev(4, 'onTransfer', 'onTransfer/001.json'),
    ev(5, 'onFinishInteraction', 'onFinishInteraction/001.json'), ev(6, 'onLackKnowLedge', 'onLackKnowLedge/001.json')]);
  assert.equal(n.interaction_events.length, 3);
  const transfer = n.interaction_events.find((x) => x.event_type === 'onTransfer');
  assert.equal(transfer.interaction_id, null);
  assert.equal(transfer.occurred_at, '2026-12-18T12:00:00.000Z', 'sem data no payload usa o recebimento');
  const finish = n.interaction_events.find((x) => x.event_type === 'onFinishInteraction');
  assert.equal(finish.occurred_at, new Date(1797600900000).toISOString());
  assert.equal(finish.details.category, 'Vendas');
  const all = JSON.stringify(n);
  for (const pii of ['5511900000000', 'atendente@exemplo.invalid', 'Atendente Ficticio', 'Cliente Ficticio']) assert.ok(!all.includes(pii), pii);
  assert.deepEqual(n.interactions.map((x) => [x.event_type, x.status]), [['onFirstInteraction', 'RUNNING'], ['onFinishInteraction', 'RESOLVED']]);
  assert.deepEqual(n.processed, [{ id: 6 }]);
  assert.deepEqual(n.failed, []);
});

// Amostras reais anonimizadas (canal Z_API, 2026-12-22).
const REAL = new URL('../fixtures/webhooks/real/', import.meta.url);
const realFixtures = () => readdirSync(REAL).flatMap((type) => readdirSync(new URL(`${type}/`, REAL)).filter((f) => f.endsWith('.json'))
  .map((f) => ({ type, body: JSON.parse(readFileSync(new URL(`${type}/${f}`, REAL), 'utf8')).payload })));

test('amostras reais: os 6 eventos passam na ingestão e na normalização', () => {
  const all = realFixtures();
  assert.deepEqual([...new Set(all.map((x) => x.type))].sort(), [...WEBHOOK_EVENTS].sort());
  for (const { type, body } of all) {
    const p = prepareInbound({ secret: SECRET, event: type, body, headers: {} });
    assert.deepEqual([p.ok, p.contract_error], [true, null], type);
    assert.equal(p.native_key === null, ['onTransfer', 'onLackKnowLedge'].includes(type), `${type}: chave nativa`);
  }
  const n = normalizeEvents(all.map(({ type, body }, i) => ({ id: i + 1, workspace_id: 'W1', event_type: type, payload: body, received_at: '2026-12-22T19:50:00Z' })));
  assert.deepEqual(n.failed, []);
  assert.ok(n.messages.length > 0 && n.messages.every((m) => ['user', 'assistant'].includes(m.role) && (m.text || m.media)), 'só conversa visível');
  assert.deepEqual(n.messages.filter((m) => m.media).map((m) => [m.role, Object.keys(m.media).join(), m.text]).sort(),
    [['user', 'audios', ''], ['user', 'images', '']], 'foto e áudio do cliente ficam, com o link em lista');
  const internal = all.filter((x) => x.type === 'onNewMessage' && isInternalMessage(x.body)).length;
  assert.ok(internal > 0);
  assert.equal(n.processed.length, internal + all.filter((x) => x.type === 'onLackKnowLedge').length, 'internas processadas sem virar mensagem');
});

test('mensagem interna: ferramenta e assistant vazio; o resto é conversa', () => {
  assert.equal(isInternalMessage({ role: 'tool', message: 'instrução' }), true);
  assert.equal(isInternalMessage({ role: 'assistant', message: ' ', images: [] }), true);
  assert.equal(isInternalMessage({ role: 'assistant', message: '', images: ['https://exemplo.invalid/a.png'] }), false, 'resposta só com anexo');
  assert.equal(isInternalMessage({ role: 'user', message: '', audios: [] }), false, 'mensagem do cliente nunca é descartada');
  assert.equal(isInternalMessage({ role: 'assistant', message: 'Olá' }), false);
});

test('normalização marca falha de contrato por evento, sem parar os outros', () => {
  const n = normalizeEvents([
    { id: 1, event_type: 'onNewMessage', payload: { assistantId: AG, contextId: 'C' } },
    { id: 2, event_type: 'onNewMessage', payload: { assistantId: AG, messageId: 'M' } },
    { id: 3, event_type: 'onStartInteraction', payload: { agentId: AG } },
    { id: 4, event_type: 'onLackKnowLedge', payload: { assistantId: AG } },
    { id: 5, event_type: 'onNewMessage', payload: null },
    { id: 6, event_type: 'onNewMessage', payload: { assistantId: AG, messageId: 'M6', contextId: 'C', message: 'oi\u0000' } },
  ]);
  assert.deepEqual(n.failed.map((f) => [f.id, f.error]), [[1, 'message_id_missing'], [2, 'context_id_missing'],
    [3, 'interaction_id_missing'], [4, 'question_missing'], [5, 'payload_not_object']]);
  assert.equal(n.messages.length, 1);
  assert.equal(n.messages[0].text, 'oi');
});

test('um item por evento e resumo do lote isola o evento recusado pelo banco', () => {
  const ev = (id, type, file) => ({ id: String(id), workspace_id: 'W1', event_type: type, payload: fx(file), received_at: '2026-12-18T12:00:00Z' });
  const items = perEvent([ev(1, 'onNewMessage', 'onNewMessage/001.json'), { id: 2, workspace_id: 'W1', event_type: 'onNewMessage', payload: {} },
    ev(3, 'onFinishInteraction', 'onFinishInteraction/001.json')]);
  assert.deepEqual(items.map((i) => [i.event_id, i.contract_error]), [[1, null], [2, 'message_id_missing'], [3, null]]);
  assert.equal(JSON.parse(items[0].messages).length, 1);
  assert.equal(JSON.parse(items[2].interaction_events).length, 1);
  const outs = [
    { event_id: '1', messages: '1', interaction_events: '0', interactions: '0', processed: '1', waiting: '0', failed: '0' },
    { event_id: '2', messages: '0', interaction_events: '0', interactions: '0', processed: '0', waiting: '0', failed: '1' },
    { error: { message: 'violates check constraint para 5511900000000' } },
  ];
  const s = batchSummary(items, outs, (x) => x.replace(/\d{8,}/g, '[telefone]'));
  assert.deepEqual([s.claimed, s.ok, s.apply_failed, s.processed, s.failed], [3, false, 1, 1, 1]);
  assert.equal(s.failed_ids, '[{"id":3}]');
  assert.equal(s.error_text, 'apply_failed: violates check constraint para [telefone]');
  assert.deepEqual(s.contract_failures, ['message_id_missing']);
  assert.equal(batchSummary(items.slice(0, 2), outs.slice(0, 2)).ok, true);
});
