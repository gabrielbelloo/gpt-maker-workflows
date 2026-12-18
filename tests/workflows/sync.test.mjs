// Testes unitários (mock) da lógica de GPTM | CORE | SINCRONIZACAO | WORKSPACE.
// Uso: node --test tests/workflows/sync.test.mjs
// Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { planRequests, normalize, messageRequests, normalizeMessages, failureEvents, syncConfig, contextIdOf, normalizePhone, toIso, shortHash } =
  require('../../workflows/core/src/sync.js');

const WS = 'WSFICTICIO1';
const AG = 'A'.repeat(32);
const H = 3600 * 1000;
const DAY = 24 * H;
const NOW = 10000 * DAY;
const ok = (ref, data, extra = {}) => ({ ok: true, ref, data, truncated: false, ended_by: 'empty_pages', ...extra });

test('primeira execução importa só initial_import_days; depois para na marca d\'água', () => {
  const first = planRequests(WS, {}, {}, NOW);
  assert.deepEqual(first.map((r) => r.ref), ['agents', 'channels', 'interactions', 'chats']);
  assert.ok(first.every((r) => r.paginate && r.return_errors && r.method === 'GET'));
  assert.equal(first[3].path, `/v2/workspace/${WS}/chats`);
  assert.deepEqual(first[2].stop_when, { field: 'startAt', at_or_below: NOW - 90 * DAY });
  assert.deepEqual(first[3].stop_when, { field: 'time', at_or_below: NOW - 90 * DAY });

  const next = planRequests(WS, { chats_watermark_ms: NOW, interactions_watermark_ms: NOW }, {}, NOW);
  assert.deepEqual(next[2].stop_when, { field: 'startAt', at_or_below: NOW - 72 * H });
  assert.deepEqual(next[3].stop_when, { field: 'time', at_or_below: NOW - 5 * 60 * 1000 });

  // Postgres devolve bigint como texto ao n8n.
  const asText = planRequests(WS, { chats_watermark_ms: String(NOW), interactions_watermark_ms: String(NOW), oldest_open_interaction_ms: '' }, {}, NOW);
  assert.deepEqual(asText.map((r) => r.stop_when), next.map((r) => r.stop_when));
});

test('atendimento aberto alarga a releitura, mas no máximo open_lookback_days', () => {
  const recent = planRequests(WS, { interactions_watermark_ms: NOW, oldest_open_interaction_ms: NOW - 5 * DAY }, {}, NOW);
  assert.equal(recent[2].stop_when.at_or_below, NOW - 5 * DAY - 1);
  const ancient = planRequests(WS, { interactions_watermark_ms: NOW, oldest_open_interaction_ms: NOW - 400 * DAY }, {}, NOW);
  assert.equal(ancient[2].stop_when.at_or_below, NOW - 30 * DAY);
});

test('configuração por cliente é validada (fora do intervalo volta ao padrão)', () => {
  const cfg = syncConfig({ overlap_ms: -1, max_chats_per_run: '50', interactions_lookback_hours: 'abc', message_batch_size: 1e9 });
  assert.equal(cfg.overlap_ms, 5 * 60 * 1000);
  assert.equal(cfg.max_chats_per_run, 50);
  assert.equal(cfg.interactions_lookback_hours, 72);
  assert.equal(cfg.message_batch_size, 25);
  assert.equal(syncConfig(null).initial_import_days, 90);
});

test('identifica contextId, normaliza telefone, datas e hash', () => {
  assert.equal(contextIdOf(`public-api-${AG}-gptm-analyst-abc`), 'gptm-analyst-abc');
  assert.equal(contextIdOf('public-api--5511999990000'), '5511999990000');
  assert.equal(contextIdOf('3FD9E15DC5E290000000'), null);
  assert.equal(normalizePhone('+55 (11) 90000-0000'), '+5511900000000');
  assert.equal(normalizePhone('123'), null);
  assert.equal(toIso(9e15), null);
  assert.equal(toIso('1000'), new Date(1000).toISOString());
  assert.equal(shortHash('C1'), shortHash('C1'));
  assert.notEqual(shortHash('C1'), shortHash('C2'));
  assert.match(shortHash('5511900000000'), /^[0-9a-f]{8}$/);
});

test('normaliza recursos casando por ref (ordem das respostas não importa)', () => {
  const plan = planRequests(WS, {}, {}, NOW);
  const n = normalize(plan, [
    ok('chats', [
      { id: `public-api-${AG}-gptm-lab-x`, agentId: AG, contactId: 'K2', type: 'API', time: 5000, createdAt: 4000, lastMessageId: 'M9' },
      { id: ' C1 ', agentId: AG, contactId: 'K1', type: 'Z_API', time: 3000, createdAt: 900, humanTalk: false, finished: false },
    ]),
    ok('interactions', [
      { id: 'I2', chatId: 'C1', agentId: AG, contactId: 'K1', contactName: 'Fulano\u0000', contactPhone: '5511900000000', status: 'RUNNING', startAt: 2000, protocol: 7 },
      { id: 'I1', chatId: 'C1', agentId: AG, contactId: 'K1', contactName: null, status: 'RESOLVED', startAt: 1000, resolvedAt: 1500 },
    ]),
    ok('channels', [{ id: 'CH1', type: 'Z_API', name: 'teste', agentId: null, connected: true }]),
    ok('agents', [{ id: AG, name: 'Agente', type: 'SUPPORT', status: 'ACTIVE' }]),
  ], NOW);
  assert.deepEqual(n.errors, []);
  assert.equal(n.agents[0].agent_type, 'SUPPORT');
  assert.equal(n.channels[0].connected, true);
  assert.equal(n.interactions[0].protocol, '7');
  assert.equal(n.chats[0].context_id, 'gptm-lab-x');
  assert.equal(n.chats[1].chat_id, 'C1');
  const k1 = n.contacts.find((c) => c.contact_id === 'K1');
  assert.deepEqual([k1.name, k1.phone_e164, k1.first_seen_at, k1.last_seen_at],
    ['Fulano', '+5511900000000', new Date(900).toISOString(), new Date(3000).toISOString()]);
  assert.deepEqual(n.watermarks, [
    { resource: 'interactions', last_seen_at: new Date(2000).toISOString() },
    { resource: 'chats', last_seen_at: new Date(5000).toISOString() },
  ]);
});

test('data no futuro não empurra a marca d\'água', () => {
  const plan = planRequests(WS, {}, {}, NOW);
  const n = normalize(plan, [ok('agents', []), ok('channels', []), ok('interactions', []),
    ok('chats', [{ id: 'C1', time: NOW + 365 * DAY }, { id: 'C2', time: NOW - 1000 }])], NOW);
  assert.deepEqual(n.watermarks.find((w) => w.resource === 'chats'), { resource: 'chats', last_seen_at: new Date(NOW - 1000).toISOString() });
  assert.equal(n.future_items, 1);
});

test('erro, resposta faltando ou truncamento não avançam a marca e viram falha registrável', () => {
  const plan = planRequests(WS, {}, {}, NOW);
  const n = normalize(plan, [
    ok('agents', []),
    { ok: false, ref: 'channels', error_class: 'transient', error_code: 'transient_exhausted', error: { message: 'HTTP 503: x' } },
    ok('interactions', [{ id: 'I1', startAt: 1 }], { truncated: true }),
  ], NOW);
  assert.deepEqual(n.errors.map((e) => [e.resource, e.error_code]),
    [['channels', 'transient_exhausted'], ['interactions', 'truncated'], ['chats', 'no_result']]);
  assert.deepEqual(n.watermarks, []);
  const events = failureEvents(WS, n.errors);
  assert.equal(events.length, 3);
  assert.equal(events[0].execution.error.message, 'GPTMAKER_API transient transient_exhausted - ws=WSFICTICIO1: channels: HTTP 503: x');
  assert.equal(events[0].execution.id, 'sync:channels');
  assert.equal(events[0].workspace_id, WS);
});

test('dados repetidos entre páginas viram um registro', () => {
  const plan = planRequests(WS, {}, {}, NOW);
  const n = normalize(plan, [ok('agents', []), ok('channels', []),
    ok('interactions', [{ id: 'I1', startAt: 1 }, { id: 'I1', startAt: 1 }]), ok('chats', [{ id: 'C1', time: 1 }, { id: 'C1 ', time: 1 }])], NOW);
  assert.equal(n.interactions.length, 1);
  assert.equal(n.chats.length, 1);
});

test('mensagens: chat novo lê até a sequência 1; chat conhecido para na última sincronização', () => {
  const reqs = messageRequests(WS, [
    { chat_id: 'C1', synced_through_ms: '9000', messages_synced_ms: null },
    { chat_id: 'C/2', synced_through_ms: 9000, messages_synced_ms: '600000' },
  ]);
  assert.deepEqual(reqs[0].stop_when, { field: 'sequence', at_or_below: 1 });
  assert.equal(reqs[0].ref, 'C1');
  assert.equal(reqs[0].max_empty_pages, 3);
  assert.equal(reqs[0].synced_through, new Date(9000).toISOString());
  assert.deepEqual(reqs[1].stop_when, { field: 'time', at_or_below: 600000 - 5 * 60 * 1000 });
  assert.equal(reqs[1].path, '/v2/chat/C%2F2/messages');
  assert.deepEqual(messageRequests(WS, []), []);
});

test('mensagens: só marca o chat lido até o início; histórico interrompido é falha; NUL removido', () => {
  const reqs = messageRequests(WS, ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((c) => ({ chat_id: c, synced_through_ms: 9000, messages_synced_ms: null })));
  const n = normalizeMessages(reqs, [
    ok('C3', [{ id: 'M3', time: 1, sequence: 1 }], { truncated: true }),
    ok('C1', [
      { id: 'M1', role: 'user', type: 'TEXT', text: 'oi\u0000', time: 100, sequence: 1, userId: null, hasError: false },
      { id: 'M2', role: 'assistant', type: 'TEXT', text: 'olá', time: 200, sequence: 2, assistantId: AG, imageUrl: 'https://x/img.png' },
      { id: 'M2', role: 'assistant', type: 'TEXT', text: 'olá', time: 200, sequence: 2, assistantId: AG, imageUrl: 'https://x/img.png' },
    ]),
    { ok: false, ref: 'C2', error_class: 'permanent', error_code: 'http_error', error: 'HTTP 404: not found' },
    ok('C4', [{ id: 'M7', time: 700, sequence: 7 }, { id: 'M8', time: 800, sequence: 8 }]),
    ok('C5', []),
  ]);
  assert.equal(n.messages.find((m) => m.message_id === 'M1').text, 'oi');
  assert.equal(n.messages.find((m) => m.message_id === 'M2').agent_id, AG);
  assert.equal(n.messages.find((m) => m.message_id === 'M2').media.imageUrl, 'https://x/img.png');
  assert.ok(n.messages.some((m) => m.message_id === 'M7'), 'mensagens de leitura incompleta também são gravadas');
  assert.deepEqual(n.done.map((d) => d.chat_id), ['C1', 'C5']);
  assert.deepEqual(n.failed.map((d) => d.chat_id), ['C2', 'C3', 'C4', 'C6']);
  assert.deepEqual(n.errors.map((e) => [e.chat_id, e.error_code]),
    [['C2', 'http_error'], ['C3', 'truncated'], ['C4', 'incomplete_history'], ['C6', 'no_result']]);
  const ev = failureEvents(WS, n.errors);
  assert.ok(ev.every((e) => !JSON.stringify(e).includes('"C2"') && !e.execution.error.message.includes(' C2')));
  assert.equal(ev[0].execution.id, `sync:messages:chat#${shortHash('C2')}`);
});

test('mensagens: chat conhecido que para na marca é concluído', () => {
  const reqs = messageRequests(WS, [{ chat_id: 'C1', synced_through_ms: 9000, messages_synced_ms: 600000 }]);
  const n = normalizeMessages(reqs, [ok('C1', [{ id: 'M9', time: 900000, sequence: 9 }, { id: 'M8', time: 100, sequence: 8 }], { ended_by: 'stop_when' })]);
  assert.deepEqual(n.done.map((d) => d.chat_id), ['C1']);
  assert.deepEqual(n.errors, []);
});
