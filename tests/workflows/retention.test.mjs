// Testes (mock) da retenção: workflows/core/src/retention.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../../workflows/core/src/retention.js');
const BASE = { months: 12, batch: 10000, max_rounds: 10 };

test('agendado: tudo, de verdade, 12 meses', () => {
  assert.deepEqual(R.retentionParams({ timestamp: 'x' }), { ...BASE, only_workspace: '', dry_run: false });
  assert.deepEqual(R.retentionParams(null), { ...BASE, only_workspace: '', dry_run: false });
});

test('entrada de teste: escopo e prévia; escopo inválido vira tudo, dry_run só com true; prazo não vem da entrada', () => {
  assert.deepEqual(R.retentionParams({ only_workspace: 'WS1', dry_run: true }), { ...BASE, only_workspace: 'WS1', dry_run: true });
  assert.equal(R.retentionParams({ only_workspace: "x' OR 1=1" }).only_workspace, '');
  assert.equal(R.retentionParams({ dry_run: 'true' }).dry_run, false);
  assert.equal(R.retentionParams({ months: 1 }).months, 12);
  assert.equal(R.retentionParams({ only_workspace: 'WS1', batch: 1 }).batch, 1);
  assert.equal(R.retentionParams({ batch: 1 }).batch, 10000, 'lote menor só com escopo de teste');
  assert.equal(R.retentionParams({ only_workspace: 'WS1', batch: 999999 }).batch, 10000);
});

test('rodadas: soma, continua enquanto o lote enche, para no limite', () => {
  const p = R.retentionParams({});
  let acc = R.accumulate(null, { messages: '10000', processing_failures: '3', more: 't', inbound_events_open: '1', external_actions_open: '0' });
  assert.equal(R.shouldContinue(acc, p), true);
  acc = R.accumulate(acc, { messages: '20', more: false, inbound_events_open: '1' });
  assert.deepEqual([acc.rounds, acc.purged.messages, acc.purged.processing_failures, acc.more], [2, 10020, 3, false]);
  assert.equal(R.accumulate(acc, { contacts: '4', more: false }).purged.contacts, 4, 'contatos anonimizados contam');
  const withChats = R.accumulate(acc, { more: false }, { chats: '5', chat_messages: '40', more: 't' });
  assert.deepEqual([withChats.purged.chats, withChats.purged.messages, withChats.more], [5, 10020, true], 'chats trocados contam e podem pedir outra rodada');
  assert.equal(R.shouldContinue(acc, p), false);
  assert.equal(R.shouldContinue({ ...acc, more: true, rounds: 10 }, p), false, 'no máximo 10 rodadas por execução');
});

test('itens abertos além do prazo: aviso uma vez por dia, sem dados pessoais', () => {
  const acc = R.accumulate(null, { more: false, inbound_events_open: '2', external_actions_open: '1' });
  assert.deepEqual(R.openItemsEvents(acc, Date.parse('2026-12-21T05:17:00Z')), []);
  const ev = R.openItemsEvents(acc, Date.parse('2026-12-21T03:17:00Z'));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].execution.id, 'retention:open:2026-12-21');
  assert.match(ev[0].execution.error.message, /eventos na fila 2, ações em andamento 1/);
  assert.deepEqual(R.openItemsEvents(R.accumulate(null, { more: false }), Date.parse('2026-12-21T03:17:00Z')), []);
});

test('resultado: prévia com contagens; expurgo com o acumulado', () => {
  const dry = R.retentionResult(R.retentionParams({ only_workspace: 'WS1', dry_run: true }), { messages: '3', external_actions_open: '1' }, null);
  assert.equal(dry.scope, 'WS1');
  assert.equal(dry.due.messages, 3);
  assert.equal(dry.due.external_actions_open, 1);
  const acc = R.accumulate(null, { messages: '3', more: 'f' });
  const real = R.retentionResult(R.retentionParams({}), null, acc);
  assert.deepEqual([real.scope, real.rounds, real.purged.messages, real.more], ['all', 1, 3, false]);
});
