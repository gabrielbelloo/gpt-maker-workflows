// Testes (mock) da lógica do analista: workflows/core/src/analyst.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const A = require('../../workflows/core/src/analyst.js');

const read = (p) => readFileSync(new URL(`../../workflows/prompts/${p}`, import.meta.url), 'utf8');
const prompt = (task) => ({ v1: { instruction: read(`${task}/v1.md`), schema: JSON.parse(read(`${task}/v1.schema.json`)) } });
const PROMPTS = { teste_infra: prompt('teste_infra'), intent: prompt('intent') };

const MESSAGES = [
  { id: 'MSG-2', role: 'assistant', type: 'TEXT', text: 'O plano anual custa R$ 100.', sent_at: '2026-12-18T10:00:05Z' },
  { id: 'MSG-1', role: 'user', type: 'TEXT', text: 'Qual o preço do plano anual?', sent_at: '2026-12-18T10:00:00Z' },
  { id: 'MSG-3', role: 'user', type: 'TEXT', text: 'Tem   desconto à vista?', sent_at: '2026-12-18T10:01:00Z' },
];
const JOB = {
  job_id: 7, workspace_id: 'WS1', job_type: 'teste_infra', prompt_version: 'v1', model: 'GPT_6_LUNA',
  analysis_workspace_id: 'WSANALISE', analyst_agent_id: 'AGANALISTA1', messages: MESSAGES, task_enabled: true, analysis_allowed: true,
};
const fixedRandom = () => 0.5;
const ok = (message) => ({ ok: true, data: { message } });
const GOOD = JSON.stringify({
  confidence: 0.9, evidence: [{ message_id: 'm1', quote: 'Qual o preço do plano anual?' }],
  questions: [
    { text: 'preço do plano anual', evidence: [{ message_id: 'm1', quote: 'preço do plano anual' }] },
    { text: 'desconto', evidence: [{ message_id: 'm3', quote: 'tem desconto à vista' }] },
  ],
});

test('pedido: transcrição em ordem com IDs curtos, contextId do analista e cliente em modo return_errors', () => {
  const s = A.prepareCall(JOB, PROMPTS, 1797600000000, fixedRandom);
  assert.equal(s.next, 'call');
  assert.match(s.context_id, /^gptm-analyst-[a-f0-9]{20}$/);
  assert.equal(s.context_id.length <= 52, true);
  assert.deepEqual({ ...s.id_map }, { m1: 'MSG-1', m2: 'MSG-2', m3: 'MSG-3' });
  const ci = s.client_input;
  assert.equal(ci.workspace_id, 'WSANALISE');
  assert.equal(ci.method, 'POST');
  assert.equal(ci.path, '/v2/agent/AGANALISTA1/conversation');
  assert.equal(ci.return_errors, true);
  assert.equal(ci.body.contextId, s.context_id);
  assert.match(ci.body.prompt, /^TAREFA:\nVocê recebe/);
  assert.equal(ci.body.prompt.includes('"id":"m1","role":"user","text":"Qual o preço do plano anual?"'), true);
  assert.equal(ci.body.prompt.includes('MSG-1'), false); // IDs reais não vão ao modelo
});

test('contextIds diferentes a cada chamada', () => {
  const ids = new Set([1, 2, 3].map((i) => A.newContextId(1797600000000 + i)));
  assert.equal(ids.size, 3);
  assert.notEqual(A.newContextId(1797600000000), A.newContextId(1797600000000));
});

test('sem chamada: config ausente, prompt desconhecido, conversa sem texto do cliente', () => {
  assert.equal(A.prepareCall({ ...JOB, analyst_agent_id: null }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, analyst_agent_id: 'AG/../x' }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, prompt_version: 'v9' }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, job_type: 'outra' }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, job_type: 'constructor' }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, prompt_version: '__proto__' }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, analysis_allowed: false }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, analysis_allowed: undefined }, PROMPTS).outcome, 'failed');
  assert.equal(A.prepareCall({ ...JOB, task_enabled: false }, PROMPTS).outcome, 'skipped');
  const empty = A.prepareCall({ ...JOB, messages: [{ id: 'X', role: 'assistant', text: 'Olá' }, { id: 'Y', role: 'user', text: ' ' }] }, PROMPTS);
  assert.equal(empty.outcome, 'skipped');
  assert.equal(A.prepareCall({ ...JOB, messages: '[]' }, PROMPTS).outcome, 'skipped');
  assert.equal(A.stopResult(empty).runs.length, 0);
});

test('transcrição longa corta as mensagens mais antigas', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ id: `M${i}`, role: 'user', text: 'x'.repeat(1500), sent_at: `2026-12-18T10:${String(i).padStart(2, '0')}:00Z` }));
  const tr = A.buildTranscript(many);
  assert.equal(tr.dropped > 0, true);
  assert.equal(JSON.stringify(tr.items).length <= 60000, true);
  assert.equal(tr.idMap[tr.items.at(-1).id], 'M79');
});

test('resposta válida: done, IDs reais na evidência, um registro de chamada', () => {
  const s = A.prepareCall(JOB, PROMPTS, 1000, fixedRandom);
  const r = A.evaluateCall(s, ok(GOOD), PROMPTS, 5000);
  assert.equal(r.outcome, 'done');
  assert.equal(r.valid_context_id, s.context_id);
  assert.deepEqual(r.output.evidence, [{ message_id: 'MSG-1', quote: 'Qual o preço do plano anual?' }]);
  assert.equal(r.output.questions[1].evidence[0].message_id, 'MSG-3');
  assert.equal(r.runs.length, 1);
  assert.deepEqual([r.runs[0].success, r.runs[0].valid, r.runs[0].latency_ms, r.runs[0].attempt], [true, true, 4000, 1]);
});

test('JSON com cerca ou texto em volta é aceito', () => {
  const s = A.prepareCall(JOB, PROMPTS);
  assert.equal(A.evaluateCall(s, ok('```json\n' + GOOD + '\n```'), PROMPTS).outcome, 'done');
  assert.equal(A.evaluateCall(s, ok('Segue: ' + GOOD), PROMPTS).outcome, 'done');
});

test('success:false (HTTP 200): nova chamada; repetido, a fila tenta mais tarde (retry)', () => {
  const reply = { ok: false, error_class: 'permanent', error_code: 'api_reported_failure', error: 'rollback-only' };
  const r1 = A.evaluateCall(A.prepareCall(JOB, PROMPTS), reply, PROMPTS);
  assert.equal(r1.next, 'retry_call');
  const r2 = A.evaluateCall(A.prepareCall(r1, PROMPTS), reply, PROMPTS);
  assert.equal(r2.outcome, 'retry');
  assert.equal(r2.runs.length, 2);
});

for (const [name, reply] of [
  ['mensagem vazia', ok('   ')],
  ['JSON inválido', ok('não sei responder')],
  ['schema inválido', ok(JSON.stringify({ confidence: 2, evidence: [], questions: [] }))],
  ['campo não previsto', ok(JSON.stringify({ confidence: 0.5, evidence: [], questions: [], extra: 1 }))],
  ['evidência inexistente (ID)', ok(JSON.stringify({ confidence: 0.5, evidence: [{ message_id: 'm9', quote: 'x' }], questions: [] }))],
  ['evidência inexistente (trecho)', ok(JSON.stringify({ confidence: 0.5, evidence: [{ message_id: 'm1', quote: 'quero cancelar' }], questions: [] }))],
  ['evidência pelo protótipo (constructor)', ok(JSON.stringify({ confidence: 0.5, evidence: [{ message_id: 'constructor', quote: 'native code' }], questions: [] }))],
  ['evidência pelo protótipo (toString)', ok(JSON.stringify({ confidence: 0.5, evidence: [{ message_id: 'toString', quote: 'function' }], questions: [] }))],
  ['evidência pelo protótipo (__proto__)', ok('{"confidence":0.5,"evidence":[{"message_id":"__proto__","quote":"object"}],"questions":[]}')],
  ['trecho curto demais', ok(JSON.stringify({ confidence: 0.5, evidence: [{ message_id: 'm1', quote: 'a' }], questions: [] }))],
  ['evidência nula', ok(JSON.stringify({ confidence: 0.5, evidence: null, questions: [] }))],
  ['campo extra com nome do protótipo', ok(JSON.stringify({ confidence: 0.5, evidence: [], questions: [], constructor: 1 }))],
]) {
  test(`${name}: uma nova tentativa com outro contextId; persistindo, failed sem saída`, () => {
    const s1 = A.prepareCall(JOB, PROMPTS);
    const r1 = A.evaluateCall(s1, reply, PROMPTS);
    assert.equal(r1.next, 'retry_call');
    assert.equal(r1.attempt, 2);
    assert.equal(r1.runs[0].valid, false);
    assert.ok(r1.runs[0].error);
    assert.deepEqual(r1.messages, JOB.messages); // volta como job para montar o novo pedido
    const s2 = A.prepareCall(r1, PROMPTS);
    assert.equal(s2.next, 'call');
    assert.equal(s2.attempt, 2);
    assert.equal(s2.runs.length, 1);
    const r2 = A.evaluateCall(s2, reply, PROMPTS);
    assert.equal(r2.outcome, 'failed');
    assert.equal(r2.output, null);
    assert.equal(r2.runs.length, 2);
    assert.notEqual(r2.runs[0].context_id, r2.runs[1].context_id);
    assert.match(r2.error, /saída inválida após 2 chamadas/);
  });
}

test('segunda chamada válida depois de uma inválida: done', () => {
  const r1 = A.evaluateCall(A.prepareCall(JOB, PROMPTS), ok('lixo'), PROMPTS);
  const s2 = A.prepareCall(r1, PROMPTS);
  const r2 = A.evaluateCall(s2, ok(GOOD), PROMPTS);
  assert.equal(r2.outcome, 'done');
  assert.equal(r2.runs.length, 2);
  assert.equal(r2.valid_context_id, r2.runs[1].context_id);
});

test('evidência num objeto fora de lista também é conferida; nula num item derruba só o item', () => {
  const nested = { confidence: 0.5, evidence: [], questions: [], };
  const bad = A.checkEvidence({ ...nested, x: { evidence: [{ message_id: 'm1', quote: 'inventado aqui' }] } }, { m1: 'MSG-1' }, { m1: 'Qual o preço?' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /\$\.x\.evidence/);
  const okNested = A.checkEvidence({ ...nested, x: { evidence: [{ message_id: 'm1', quote: 'qual o preço' }] } }, { m1: 'MSG-1' }, { m1: 'Qual o preço?' });
  assert.equal(okNested.ok, true);
  assert.equal(okNested.output.x.evidence[0].message_id, 'MSG-1');
  const items = A.checkEvidence({ ...nested, questions: [{ text: 'a', evidence: null }, { text: 'b', evidence: [{ message_id: 'm1', quote: 'preço' }] }] },
    { m1: 'MSG-1' }, { m1: 'Qual o preço?' });
  assert.deepEqual([items.ok, items.output.questions.length, items.dropped], [true, 1, 1]);
});

test('trecho de evidência gravado sem dados pessoais', () => {
  const r = A.checkEvidence({ evidence: [{ message_id: 'm1', quote: 'meu email é fulano@exemplo.com' }] }, { m1: 'MSG-1' },
    { m1: 'Oi, meu email é fulano@exemplo.com' });
  assert.equal(r.ok, true);
  assert.equal(r.output.evidence[0].quote.includes('@exemplo.com'), false);
});

test('item de lista com evidência inexistente ou vazia é descartado; o resto vale', () => {
  const reply = JSON.stringify({
    confidence: 0.7, evidence: [],
    questions: [
      { text: 'preço', evidence: [{ message_id: 'm1', quote: 'preço do plano' }] },
      { text: 'inventada', evidence: [{ message_id: 'm1', quote: 'vocês entregam em Portugal?' }] },
      { text: 'sem evidência', evidence: [] },
      { text: 'do agente', evidence: [{ message_id: 'm2', quote: 'custa R$ 100' }] },
    ],
  });
  const r = A.evaluateCall(A.prepareCall(JOB, PROMPTS), ok(reply), PROMPTS);
  assert.equal(r.outcome, 'done');
  assert.deepEqual(r.output.questions.map((q) => q.text), ['preço', 'do agente']);
  assert.equal(r.runs[0].dropped_items, 2);
});

test('falha transitória do cliente: sem nova chamada imediata; a fila reprograma (retry)', () => {
  const r = A.evaluateCall(A.prepareCall(JOB, PROMPTS), { ok: false, error_class: 'transient', error_code: 'transient_exhausted', error: 'HTTP 503' }, PROMPTS);
  assert.equal(r.outcome, 'retry');
  assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].success, false);
});

test('falha permanente do cliente (agente não analista, 404): failed sem nova chamada', () => {
  const r = A.evaluateCall(A.prepareCall(JOB, PROMPTS), { ok: false, error_class: 'permanent', error_code: 'write_not_allowed', error: 'agente não cadastrado como analista' }, PROMPTS);
  assert.equal(r.outcome, 'failed');
  assert.equal(r.runs.length, 1);
});

test('erro registrado sem dados pessoais', () => {
  const r = A.evaluateCall(A.prepareCall(JOB, PROMPTS), { ok: false, error_class: 'permanent', error_code: 'http_error', error: 'HTTP 400: fulano@exemplo.com 5511988887777' }, PROMPTS);
  assert.equal(r.runs[0].error.includes('@exemplo.com'), false);
  assert.equal(r.runs[0].error.includes('988887777'), false);
});

test('schema: subconjunto suportado', () => {
  const schema = { type: 'object', required: ['a'], additionalProperties: false,
    properties: { a: { type: 'integer', minimum: 1 }, b: { type: ['string', 'null'], enum: ['x', null] }, c: { type: 'array', maxItems: 1, items: { type: 'boolean' } } } };
  assert.deepEqual(A.validateSchema({ a: 1, b: null, c: [true] }, schema), []);
  assert.equal(A.validateSchema({ a: 1.5 }, schema).length, 1);
  assert.equal(A.validateSchema({ b: 'y' }, schema).length, 2);
  assert.equal(A.validateSchema({ a: 1, c: [1, 2] }, schema).length, 3);
  assert.equal(A.validateSchema([], schema).length, 1);
});

test('limites do executor num lugar só', () => {
  assert.deepEqual(A.EXECUTOR_LIMITS, { batch: 3, max_running: 3, max_attempts: 5, max_messages: 200 });
});

test('todo prompt versionado tem schema com confidence e evidence', () => {
  const schema = PROMPTS.teste_infra.v1.schema;
  assert.deepEqual(schema.required.slice(0, 2), ['confidence', 'evidence']);
  assert.equal(schema.properties.evidence.$ref, '#evidence');
});

test('consolidar: casa por job_id; item de erro sem job_id vale para a mesma posição e volta para a fila', () => {
  const jobs = [{ job_id: 1 }, { job_id: 2 }, { job_id: 3 }];
  const done = A.evaluateCall(A.prepareCall({ ...JOB, job_id: 3 }, PROMPTS), ok(GOOD), PROMPTS);
  const skipped = A.stopResult(A.prepareCall({ ...JOB, job_id: 1, messages: [] }, PROMPTS));
  const c = A.consolidate(jobs, [skipped, { error: 'Workflow did not finish' }, done]);
  assert.deepEqual(c.outcomes.map((o) => [o.job_id, o.outcome]), [[1, 'skipped'], [2, 'retry'], [3, 'done']]);
  assert.match(c.outcomes[1].error, /^subworkflow: Workflow did not finish/);
  assert.equal(c.outcomes[2].valid_context_id, done.runs[0].context_id);
  assert.equal(c.runs.length, 1);
  assert.deepEqual(A.consolidate([{ job_id: 9 }], []).outcomes[0].outcome, 'retry');
});

test('falhas definitivas viram eventos do tratamento de erros, mascarados', () => {
  const ev = A.failureEvents('[{"job_id": 5, "workspace_id": "WS1", "task": "teste_infra", "error": "HTTP 400 fulano@exemplo.com"}]');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].workflow.name, 'GPTM | CORE | ANALISTA | EXECUTOR');
  assert.equal(ev[0].execution.id, 'analysis:job:5');
  assert.equal(ev[0].execution.error.message.includes('@exemplo.com'), false);
  assert.deepEqual(A.failureEvents(null), []);
});

const INTENT = { ...JOB, job_type: 'intent', task_rules: { hot_score: 70, products: ['Plano Anual'] } };
const intentAnswer = (o) => JSON.stringify({ score: 60, stage: 'avaliando', confidence: 0.8, evidence: [{ message_id: 'm3', quote: 'Tem desconto à vista?' }], signals: [], ...o });

test('intenção: produtos do cliente vão no pedido; a nota de corte, não', () => {
  const p = A.prepareCall(INTENT, PROMPTS).client_input.body.prompt;
  assert.match(p, /\n\nDADOS DO CLIENTE \(JSON\):\n\{"products":\["Plano Anual"\]\}\n\nCONVERSA \(JSON\):\n/);
  assert.equal(p.includes('hot_score'), false);
  assert.match(A.prepareCall({ ...INTENT, task_rules: '{"products":["X"]}' }, PROMPTS).client_input.body.prompt, /"products":\["X"\]/);
  assert.match(A.prepareCall({ ...INTENT, task_rules: null }, PROMPTS).client_input.body.prompt, /\{"products":null\}/);
  assert.equal(A.prepareCall(JOB, PROMPTS).client_input.body.prompt.includes('DADOS DO CLIENTE'), false); // tarefa que não pede dados
});

test('intenção: lista de produtos grande demais falha sem chamar o analista', () => {
  const s = A.prepareCall({ ...INTENT, task_rules: { products: Array(2000).fill('produto') } }, PROMPTS);
  assert.deepEqual([s.next, s.outcome], ['finish', 'failed']);
  assert.match(s.error, /rules\.intent/);
});

test('transcrição com o dia de cada mensagem no fuso do Brasil', () => {
  const { items } = A.buildTranscript([{ id: 'A', role: 'user', text: 'oi', sent_at: '2026-12-18T02:30:00Z' }, { id: 'B', role: 'user', text: 'oi', sent_at: null }]);
  assert.deepEqual(items.map((i) => i.date), ['2026-12-17', undefined]);
});

test('intenção: o que só a empresa disse não vira evidência', () => {
  const s = A.prepareCall(INTENT, PROMPTS);
  const r = A.evaluateCall(s, ok(intentAnswer({
    evidence: [{ message_id: 'm2', quote: 'O plano anual custa' }, { message_id: 'm3', quote: 'Tem desconto à vista?' }],
    signals: [
      { kind: 'budget', value: 'R$ 100', confidence: 0.9, evidence: [{ message_id: 'm2', quote: 'custa R$ 100' }] },
      { kind: 'product', value: 'Plano Anual', confidence: 0.9, evidence: [{ message_id: 'm2', quote: 'plano anual' }, { message_id: 'm1', quote: 'plano anual' }] },
    ] })), PROMPTS);
  assert.equal(r.outcome, 'done');
  assert.deepEqual(r.output.evidence.map((e) => e.message_id), ['MSG-3']);
  assert.deepEqual(r.output.signals.map((x) => [x.kind, x.evidence.map((e) => e.message_id)]), [['product', ['MSG-1']]]);
  assert.equal(r.runs[0].dropped_items, 1);
  assert.equal(A.evaluateCall(s, ok(intentAnswer({ evidence: [{ message_id: 'm9', quote: 'nada' }] })), PROMPTS).next, 'retry_call'); // inexistente continua inválida
});

test('intenção: sem interesse (etapa nula) é resposta válida; etapa fora da lista, não', () => {
  const s = A.prepareCall(INTENT, PROMPTS);
  assert.equal(A.evaluateCall(s, ok(intentAnswer({ score: 0, stage: null, evidence: [] })), PROMPTS).outcome, 'done');
  assert.equal(A.evaluateCall(s, ok(intentAnswer({ stage: 'quente' })), PROMPTS).next, 'retry_call');
});
