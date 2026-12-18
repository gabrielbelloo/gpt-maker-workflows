// Testes unitários (mock) do Error Workflow GPTM | CORE | ERROS | TRATAMENTO.
// Uso: node --test tests/workflows/error-handler.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildFailure, classify } = require('../../workflows/core/src/error-handler.js');
const { maskPersonalData } = require('../../workflows/core/src/mask.js');

test('classe explícita do cliente GPT Maker prevalece', () => {
  assert.equal(classify('GPTMAKER_API permanent http_error 404: código 500 no corpo'), 'permanent');
  assert.equal(classify('GPTMAKER_API transient transient_exhausted 503: x'), 'transient');
});

test('erros de rede e 5xx são transitórios; demais permanentes', () => {
  for (const m of ['connect ECONNREFUSED 10.0.0.1:5432', 'Request timed out', 'HTTP 503 Service Unavailable', 'socket hang up']) {
    assert.equal(classify(m), 'transient', m);
  }
  for (const m of ['duplicate key value violates unique constraint', 'Cannot read properties of undefined', '']) {
    assert.equal(classify(m), 'permanent', m);
  }
});

test('mascara e-mail e telefone, preserva números curtos', () => {
  const masked = maskPersonalData('cliente joao.silva@exemplo.com.br ligou de +55 (11) 98888-7777 no protocolo 4521');
  assert.equal(masked, 'cliente [email] ligou de [telefone] no protocolo 4521');
  assert.equal(maskPersonalData('5511988887777'), '[telefone]');
});

test('monta a linha a partir de erro de execução', () => {
  const row = buildFailure({
    execution: { id: '231', lastNodeExecuted: 'Chamar GPT Maker (sandbox)', error: { message: 'GPTMAKER_API transient transient_exhausted 502: x' } },
    workflow: { id: 'w1', name: 'GPTM | CORE | GPTMAKER | CLIENTE' },
  });
  assert.deepEqual(row, {
    workflow: 'GPTM | CORE | GPTMAKER | CLIENTE', node: 'Chamar GPT Maker (sandbox)',
    error_class: 'transient', error_message: 'GPTMAKER_API transient transient_exhausted 502: x', input_ref: 'execution:231',
    workspace_id: null,
  });
});

test('associa a falha ao cliente pelo ws= da mensagem ou pelo campo do evento', () => {
  const tagged = buildFailure({ execution: { id: '1', error: { message: 'GPTMAKER_API permanent http_error 404 ws=ABC123: x' } } });
  assert.equal(tagged.workspace_id, 'ABC123');
  const explicit = buildFailure({ workspace_id: 'XYZ', execution: { id: '2', error: { message: 'falha' } } });
  assert.equal(explicit.workspace_id, 'XYZ');
});

test('erro de gatilho (sem execução) e evento vazio não quebram', () => {
  const row = buildFailure({ trigger: { mode: 'trigger', error: { message: 'Webhook inválido' } }, workflow: { name: 'W' } });
  assert.equal(row.input_ref, 'trigger:trigger');
  assert.equal(row.error_class, 'permanent');
  const empty = buildFailure({});
  assert.equal(empty.workflow, 'desconhecido');
  assert.equal(empty.error_message, 'erro sem mensagem');
});
