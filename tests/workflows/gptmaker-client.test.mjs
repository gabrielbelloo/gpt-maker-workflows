// Testes unitários (mock) da lógica do subworkflow GPTM | CORE | GPTMAKER | CLIENTE.
// Uso: node --test tests/workflows/gptmaker-client.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { prepare, evaluate, result, errorMessage, KNOWN_CREDENTIALS } = require('../../workflows/core/src/gptmaker-client.js');

const TENANT = [{ status: 'active', credential_key: 'sandbox' }];
const base = { workspace_id: 'WS1', method: 'GET', path: '/v2/workspaces' };

test('prepara GET simples', () => {
  const s = prepare(base, TENANT);
  assert.equal(s.next, 'request');
  assert.equal(s.request.method, 'GET');
  assert.deepEqual(s.request.query_effective, {});
});

test('rejeita entradas inválidas sem chamar a API', () => {
  const cases = [
    [{ ...base, workspace_id: '' }, 'invalid_input'],
    [{ ...base, path: '/v1/x' }, 'invalid_input'],
    [{ ...base, path: 'https://evil.example/v2/x' }, 'invalid_input'],
    [{ ...base, path: '/v2/../x' }, 'invalid_input'],
    [{ ...base, path: '/v2//x' }, 'invalid_input'],
    [{ ...base, path: '/v2/agent/{agentId}' }, 'invalid_input'],
    [{ ...base, path: '/v2/x?a=1' }, 'invalid_input'],
    [{ ...base, path: '/v2/x@evil.example' }, 'invalid_input'],
    [{ ...base, method: 'PATCH' }, 'invalid_input'],
    [{ ...base, method: 'POST', path: '/v2/x' }, 'invalid_input'],
    [{ ...base, method: 'DELETE', path: '/v2/x' }, 'invalid_input'],
    [{ ...base, body: { a: 1 } }, 'invalid_input'],
    [{ ...base, paginate: true, query: { page: 3 } }, 'invalid_input'],
    [{ ...base, query: { a: { b: 1 } } }, 'invalid_input'],
    [{ ...base, page_size: 500 }, 'invalid_input'],
    [{ ...base, stop_when: { field: 'time', at_or_below: 1 } }, 'invalid_input'],
    [{ ...base, paginate: true, stop_when: { field: 'time', at_or_below: '1' } }, 'invalid_input'],
    [{ ...base, paginate: true, max_empty_pages: 9 }, 'invalid_input'],
  ];
  for (const [input, code] of cases) {
    const s = prepare(input, TENANT);
    assert.equal(s.next, 'finish', JSON.stringify(input));
    assert.equal(s.error_code, code, JSON.stringify(input));
    assert.equal(s.error_class, 'permanent');
  }
});

test('isolamento: cliente ausente, inativo ou sem credencial conhecida', () => {
  assert.equal(prepare(base, []).error_code, 'tenant_not_found');
  assert.equal(prepare(base, [{ status: 'paused', credential_key: 'sandbox' }]).error_code, 'tenant_inactive');
  assert.equal(prepare(base, [{ status: 'active', credential_key: 'outro' }]).error_code, 'credential_unknown');
  assert.equal(prepare(base, [{ status: 'active', credential_key: null }]).error_code, 'credential_unknown');
});

test('sem paginação devolve o corpo como veio', () => {
  const s = evaluate(prepare(base, TENANT), { statusCode: 200, body: [{ id: 'a' }] });
  const r = result(s);
  assert.equal(r.ok, true);
  assert.equal(r.envelope, 'list');
  assert.deepEqual(r.data, [{ id: 'a' }]);
});

test('paginação percorre os três envelopes até a página vazia', () => {
  for (const wrap of [(x) => x, (x) => ({ data: x, count: 3 }), (x) => ({ data: x, count: 3, pages: 2, page: 1 })]) {
    let s = prepare({ ...base, paginate: true, page_size: 2 }, TENANT);
    s = evaluate(s, { statusCode: 200, body: wrap([{ id: 1 }, { id: 2 }]) });
    assert.equal(s.next, 'request');
    assert.deepEqual(s.request.query_effective, { page: 2, pageSize: 2 });
    s = evaluate(s, { statusCode: 200, body: wrap([{ id: 3 }]) });
    assert.equal(s.next, 'request');
    s = evaluate(s, { statusCode: 200, body: wrap([]) });
    const r = result(s);
    assert.equal(r.ok, true);
    assert.equal(r.count, 3);
    assert.equal(r.pages_read, 3);
    assert.equal(r.truncated, false);
  }
});

test('stop_when encerra na página que alcança o valor (lista decrescente)', () => {
  let s = prepare({ ...base, paginate: true, page_size: 2, stop_when: { field: 'time', at_or_below: 50 } }, TENANT);
  s = evaluate(s, { statusCode: 200, body: [{ id: 1, time: 90 }, { id: 2, time: 80 }] });
  assert.equal(s.next, 'request');
  s = evaluate(s, { statusCode: 200, body: [{ id: 3, time: 60 }, { id: 4, time: 40 }] });
  const r = result(s);
  assert.equal(r.ok, true);
  assert.equal(r.stopped_early, true);
  assert.equal(r.ended_by, 'stop_when');
  assert.equal(r.count, 4);
});

test('max_empty_pages tolera páginas vazias no meio (paginação de mensagens)', () => {
  let s = prepare({ ...base, paginate: true, page_size: 1, max_empty_pages: 2 }, TENANT);
  s = evaluate(s, { statusCode: 200, body: [{ id: 6 }] });
  s = evaluate(s, { statusCode: 200, body: [] });
  assert.equal(s.next, 'request');
  s = evaluate(s, { statusCode: 200, body: [{ id: 2 }] });
  s = evaluate(s, { statusCode: 200, body: [] });
  assert.equal(s.next, 'request');
  s = evaluate(s, { statusCode: 200, body: [] });
  const r = result(s);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.map((x) => x.id), [6, 2]);
  assert.equal(r.ended_by, 'empty_pages');
});

test('paginação para no limite de páginas e avisa', () => {
  let s = prepare({ ...base, paginate: true, page_size: 1, max_pages: 2 }, TENANT);
  s = evaluate(s, { statusCode: 200, body: [{ id: 1 }] });
  s = evaluate(s, { statusCode: 200, body: [{ id: 2 }] });
  const r = result(s);
  assert.equal(r.truncated, true);
  assert.equal(r.count, 2);
});

test('4xx é permanente, sem nova tentativa', () => {
  const s = evaluate(prepare(base, TENANT), { statusCode: 404, body: { error: 'not found' } });
  assert.equal(s.next, 'finish');
  assert.equal(s.error_class, 'permanent');
  assert.equal(s.attempt, 1);
});

test('5xx, 429 e falha de rede em GET: duas novas tentativas com espera 2 s e 4 s', () => {
  for (const response of [{ statusCode: 503, body: '' }, { statusCode: 429, body: '' }, { error: { message: 'timeout' } }]) {
    let s = prepare(base, TENANT);
    s = evaluate(s, response);
    assert.equal(s.next, 'retry');
    assert.equal(s.wait_seconds, 2);
    s = evaluate(s, response);
    assert.equal(s.wait_seconds, 4);
    s = evaluate(s, response);
    assert.equal(s.next, 'finish');
    assert.equal(s.error_class, 'transient');
    assert.equal(s.error_code, 'transient_exhausted');
  }
});

test('mensagem de erro traz só a mensagem da API, mascarada, nunca o corpo inteiro', () => {
  const s = evaluate(prepare(base, TENANT), { statusCode: 400, body: { error: 'contato ana@exemplo.com inválido', contact: { phone: '5511988887777' } } });
  assert.equal(s.error, 'HTTP 400: contato [email] inválido');
  const net = evaluate(prepare(base, TENANT), { error: { code: 'ECONNRESET', message: 'socket hang up', config: { headers: { Authorization: 'x' } } } });
  assert.equal(net.last_error, 'ECONNRESET socket hang up');
});

test('erro lançado leva classe, código, status e cliente', () => {
  const r = result(evaluate(prepare(base, TENANT), { statusCode: 404, body: { error: 'Agent not found!' } }));
  assert.equal(errorMessage(r), 'GPTMAKER_API permanent http_error 404 ws=WS1: HTTP 404: Agent not found!');
  assert.equal(errorMessage(result(prepare({ ...base, workspace_id: 'a b' }, []))), 'GPTMAKER_API permanent tenant_not_found -: cliente não cadastrado');
});

test('cada credencial conhecida tem uma saída em "Escolher credencial" ligada a um HTTP Request', () => {
  const w = JSON.parse(readFileSync(new URL('../../workflows/core/templates/gptm-core-gptmaker-cliente.json', import.meta.url), 'utf8'));
  const sw = w.nodes.find((n) => n.name === 'Escolher credencial');
  assert.equal(sw.parameters.numberOutputs, KNOWN_CREDENTIALS.length);
  const outs = w.connections['Escolher credencial'].main;
  assert.equal(outs.length, KNOWN_CREDENTIALS.length);
  KNOWN_CREDENTIALS.forEach((key, i) => {
    const http = w.nodes.find((n) => n.name === outs[i][0].node);
    assert.equal(http.type, 'n8n-nodes-base.httpRequest');
    assert.equal(http.parameters.url.startsWith('=https://api.gptmaker.ai'), true);
    assert.equal(http.parameters.options.redirect.redirect.followRedirects, false);
    assert.equal(prepare(base, [{ status: 'active', credential_key: key }]).credential_index, i);
  });
});

test('HTTP 200 com success=false ou só {error} é falha', () => {
  let s = evaluate(prepare(base, TENANT), { statusCode: 200, body: { success: false, error: 'rollback-only' } });
  assert.equal(s.error_code, 'api_reported_failure');
  s = evaluate(prepare(base, TENANT), { statusCode: 200, body: { error: 'Instance not found' } });
  assert.equal(s.error_code, 'api_error');
});

test('retentativa bem-sucedida reinicia o contador na página seguinte', () => {
  let s = prepare({ ...base, paginate: true, page_size: 1 }, TENANT);
  s = evaluate(s, { statusCode: 502, body: '' });
  assert.equal(s.attempt, 2);
  s = evaluate(s, { statusCode: 200, body: [{ id: 1 }] });
  assert.equal(s.attempt, 1);
  assert.equal(s.page, 2);
});

test('resultado não expõe estado interno', () => {
  const r = result(evaluate(prepare(base, TENANT), { statusCode: 200, body: { a: 1 } }));
  assert.deepEqual(Object.keys(r).sort(), ['attempts', 'data', 'envelope', 'ok', 'ref', 'status', 'workspace_id']);
  assert.equal(result(prepare({ ...base, ref: 'chats' }, TENANT)).ref, 'chats');
});
