// Testes (mock) das decisões na planilha: workflows/core/src/decisions.js. As regras de cada aba estão em identity e radar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const D = require('../../workflows/core/src/decisions.js');

const O = { key: 'id', mark: 'criada', field: 'decisao', values: { SIM: 'yes', 'NÃO': 'no', NAO: 'no' }, id: (x) => x.id, current: (x) => x.now, checked: ['texto'],
  row: (x) => ({ id: String(x.id), criada: '30/12/2026 14:00', texto: x.text }), notes: { changed: 'mudou', repeated: 'repetida', unknown: 'desconhecida' } };
const ITEM = { id: 1, text: 'abc', now: null };
const line = (extra) => ({ id: '1', criada: '30/12/2026 14:00', texto: 'abc', decisao: '', responsavel: '', observacao: '', aviso: '', ...extra });
const read = (...rows) => D.sheetDecisions(rows, [ITEM], O);

test('decisão com acento, espaço e minúscula é reconhecida', () => {
  assert.deepEqual(read(line({ decisao: ' não ', responsavel: ' Ana ', observacao: ' ok ' })).decisions, [{ id: '1', decision: 'no', by: 'Ana', note: 'ok' }]);
});

test('palavra do protótipo não vira decisão', () => {
  for (const v of ['constructor', '__proto__', 'toString']) assert.deepEqual([read(line({ decisao: v, responsavel: 'Ana' })).decisions, read(line({ decisao: v, responsavel: 'Ana' })).notes[1]], [[], 'desconhecida']);
});

test('linhas repetidas: nenhuma vale; o aviso fica até alguém decidir de novo', () => {
  const r = read(line({ decisao: 'SIM', responsavel: 'Ana' }), line());
  assert.deepEqual([r.decisions, r.clear, r.notes[1]], [[], ['1'], 'repetida']);
  assert.equal(read(line({ aviso: 'repetida' })).notes[1], 'repetida');
  assert.equal(read(line({ aviso: 'outro texto' })).notes[1], undefined);
});

test('linha desconhecida só sai se tiver a nossa marca', () => {
  assert.deepEqual(read(line({ id: '9' })).delete_keys, ['9']);
  assert.deepEqual(read(line({ id: '9', criada: 'minha anotação' })).delete_keys, []);
});

test('gravação: limpa só a decisão recusada e tira o que saiu da consulta', () => {
  const keep = read(line({ decisao: 'SIM', responsavel: 'Ana', texto: 'outro' }));
  const w = D.decisionWrite('WS1', 'aba', keep, [ITEM], keep.notes, O);
  assert.deepEqual(w.rows, [{ id: '1', criada: '30/12/2026 14:00', texto: 'abc', aviso: 'mudou', _clear: ['decisao'] }]);
  assert.deepEqual(D.decisionWrite('WS1', 'aba', keep, [], {}, O).delete_keys, ['1']);
});

test('contato sem nome, sem canal ou com canal desconhecido', () => {
  assert.equal(D.contactLabel(null), 'Sem nome');
  assert.equal(D.contactLabel({ name: 'Ana', channels: ['WIDGET', 'NOVO'], tail: null }), 'Ana · NOVO e Site');
});
