// Testes (mock) do alerta antecipado de churn: workflows/estrategico/src/churn.js e prompts/churn (D-080). Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../../workflows/estrategico/src/churn.js');
const A = require('../../workflows/core/src/analyst.js');
const S = require('../../workflows/core/src/sheets.js');

const NOW = Date.UTC(2026, 11, 31, 18, 0);
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
const sig = (type, o) => ({ type, confidence: 0.9, evidence: [{ message_id: `M-${type}`, quote: `trecho ${type}` }], ...o });
const SENT = Object.fromEntries(['leaving', 'thinking', 'competitor', 'billing', 'upset'].map((t, k) => [`M-${t}`, ago(1 + k)]));
const run = (signals, o = {}, r = {}) => ({ chat_id: 'C1', run_id: 7, covered_until: ago(1), messages: SENT, earlier_day: true,
  output: { relationship: 'customer', signals, mood_before: 'good', reason: 'Preço alto', justification: 'O cliente acha caro.', ...o }, ...r });
const person = (o) => ({ decided_at: null, runs: [], complaints: null, cases: null, contact: null, ...o });
const COMPLAINTS = { days: 3, last_at: ago(2), items: [{ chat_id: 'C2', message_id: 'V1', quote: 'de novo isso' }] };
const CASES = (total) => ({ total, last_at: ago(3), chat_id: 'C3' });
const CONTACT = { recent: 0, before: 12, last_at: ago(16), chat_id: 'C4' };
const risk = (o, rules) => C.churnRisk(person(o), rules, NOW);
const level = (o, rules) => (risk(o, rules) || { severity: 'baixo' }).severity;

test('cada nível vem da soma dos sinais', () => {
  assert.equal(level({}), 'baixo');
  assert.equal(level({ runs: [run([sig('leaving')])] }), 'high', 'pedir para cancelar basta');
  for (const t of ['thinking', 'competitor']) assert.equal(level({ runs: [run([sig(t)])] }), 'medium', t);
  assert.equal(level({ runs: [run([sig('thinking'), sig('competitor')])] }), 'high');
  assert.equal(level({ cases: CASES(2) }), 'medium');
  for (const o of [{ runs: [run([sig('billing')])] }, { runs: [run([sig('upset')])] }, { cases: CASES(1) }, { complaints: COMPLAINTS }, { contact: CONTACT }]) assert.equal(level(o), 'baixo', JSON.stringify(o));
  assert.equal(level({ runs: [run([sig('billing')])], cases: CASES(1) }), 'medium');
  assert.equal(level({ complaints: COMPLAINTS, contact: CONTACT, cases: CASES(1) }), 'high', 'sem a IA também');
  assert.deepEqual(risk({ runs: [run([sig('leaving'), sig('thinking')])] }).signals, ['leaving'], 'o mesmo sinal não soma duas vezes');
});

test('o que não vale como sinal', () => {
  const none = (r) => assert.equal(risk({ runs: [r] }), null);
  none(run([sig('leaving', { confidence: 0.5 })]));
  none(run([sig('leaving', { confidence: 'x' })]));
  none(run([sig('constructor')]));
  none(run([sig('leaving', { evidence: [{ message_id: 'M-da-empresa', quote: 'quer cancelar?' }] })]));
  none(run([sig('leaving', { evidence: [{ message_id: 'constructor', quote: 'x' }] })]));
  for (const rel of ['prospect', 'former']) none(run([sig('leaving')], { relationship: rel }));
  assert.equal(level({ runs: [run([sig('leaving')], { relationship: 'unclear' })] }), 'high');
  none(run([sig('leaving')], {}, { messages: { 'M-leaving': ago(31) } }));
  assert.equal(risk({ runs: [run([])], cases: CASES(1) }), null);
  assert.equal(risk({ runs: [{ output: null }, 'x'] }), null, 'resposta expurgada');
  // A conversa mais nova diz se ainda é cliente.
  assert.equal(risk({ runs: [run([], { relationship: 'former' }), run([sig('leaving')])] }), null);
  assert.equal(level({ runs: [run([sig('leaving')]), run([], { relationship: 'prospect' })] }), 'high');
});

test('piora de humor só em relação a outro dia', () => {
  const up = (o, r) => (risk({ runs: [run([sig('upset'), sig('billing')], o, r)] }) || { signals: [] }).signals.includes('mood_drop');
  assert.equal(up(), true);
  assert.equal(up({ mood_before: 'neutral' }), true);
  assert.equal(up({ mood_before: 'bad' }), false, 'já estava mal');
  assert.equal(up({ mood_before: null }), false);
  assert.equal(up({}, { earlier_day: false }), false, 'o banco diz que foi tudo num dia só');
});

test('decisão de uma pessoa zera os sinais de antes', () => {
  const o = { runs: [run([sig('leaving')])], cases: CASES(2) }; // sinais de 1 e de 3 dias atrás
  assert.deepEqual(risk({ ...o, decided_at: ago(2) }).signals, ['leaving']);
  assert.equal(risk({ ...o, decided_at: ago(0.5) }), null);
  assert.equal(risk({ ...o, decided_at: ago(1) }), null, 'na mesma hora não conta');
});

test('caso: conversa do sinal mais forte, motivo, fatos e trechos', () => {
  const r = risk({ runs: [run([sig('competitor')], { reason: 'Recebeu proposta', justification: 'Recebeu proposta e pediu desconto. Ligar em 11 98765-4321.' })], complaints: COMPLAINTS, cases: CASES(3), contact: { ...CONTACT, recent: 1, before: 17 } });
  assert.deepEqual(r.signals, ['competitor', 'open_cases', 'repeated_complaints', 'contact_drop'], 'do mais forte ao mais fraco');
  assert.deepEqual([r.chat_id, r.severity, r.topic, r.run_id, r.signal_at], ['C1', 'high', 'Recebeu proposta', 7, ago(2)]);
  assert.ok(!/98765/.test(r.justification));
  assert.match(r.justification, /pediu desconto.*3 atendimentos terminaram sem solução.*Reclamou em 3 dias diferentes.*cerca de 4 dias a cada duas semanas; nas últimas duas, escreveu em 1\.$/);
  assert.deepEqual(r.evidence, [{ message_id: 'M-competitor', quote: 'trecho competitor' }, { message_id: 'V1', quote: 'de novo isso' }]);
  const facts = risk({ cases: CASES(2) });
  assert.deepEqual([facts.topic, facts.run_id, facts.chat_id, facts.evidence], ['Mais de um problema sem solução', null, 'C3', []]);
  assert.match(risk({ contact: CONTACT, cases: CASES(1) }).justification, /nas últimas duas, não escreveu\.$/);
  // No máximo 5 trechos, sem repetir e só de mensagens que o cliente enviou.
  const q = (...ids) => ids.map((id) => ({ message_id: id, quote: `t${id}` })), sent = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => [id, ago(1)]));
  const many = risk({ runs: [run([sig('competitor', { evidence: q('a', 'fora', 'b', 'c') }), sig('thinking', { evidence: q('a', 'd', 'e', 'f') })], {}, { messages: sent })] });
  assert.deepEqual(many.evidence.map((e) => e.message_id), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(risk({ runs: [run([sig('leaving')], { reason: null, justification: '' })] }).topic, 'Quer cancelar ou sair');
  // Duas conversas da mesma pessoa: vale o sinal mais novo de cada tipo.
  const two = risk({ runs: [run([sig('leaving')], {}, { chat_id: 'NOVA' }), run([sig('leaving')], {}, { chat_id: 'VELHA', messages: { 'M-leaving': ago(9) } })] });
  assert.deepEqual([two.chat_id, two.signals, two.evidence.length], ['NOVA', ['leaving'], 1]);
});

test('pontos do cliente e jsonb como texto', () => {
  assert.equal(level({ runs: [run([sig('billing')])] }, { points: { billing: 3 } }), 'high');
  assert.equal(level({ runs: [run([sig('leaving')])] }, JSON.stringify({ points: { leaving: 0 } })), 'baixo', '0 desliga');
  assert.deepEqual(risk({ runs: [run([sig('leaving'), sig('billing')])] }, { points: { billing: 0 } }).signals, ['leaving'], 'desligado nem aparece no caso');
  for (const bad of [9, -1, 1.5, '3', null]) assert.equal(C.churnPoints({ points: { leaving: bad } }).leaving, 3, String(bad));
  assert.equal(C.churnPoints(null).thinking, 2);
  const text = (r) => ({ ...r, output: JSON.stringify(r.output), messages: JSON.stringify(r.messages) });
  assert.equal(C.churnRisks({ rules: null, people: JSON.stringify([person({ runs: [text(run([sig('leaving')]))] }), person({})]) }, NOW).length, 1);
});

const CASE = { case_id: 9, status: 'open', severity: 'high', signals: ['leaving', 'billing'], topic: 'Cobrança em dobro', justification: 'Foi cobrado duas vezes e quer sair.', evidence: [{ message_id: 'M1', quote: 'quero cancelar' }],
  created_at: '2026-12-31T17:30:00Z', last_signal_at: '2026-12-31T16:00:00Z', alerted_at: null, decided_by: null, agent_name: 'Suporte', contact: { name: 'Maria Teste', tail: '1234', channels: ['Z_API'] } };

test('alerta: só alto, sem ninguém tratando, recente e uma vez', () => {
  const alerts = (o) => C.churnAlerts({ workspace_id: 'WS1', cases: [{ ...CASE, ...o }] }, NOW);
  const [a] = alerts({});
  assert.deepEqual([a.source, a.dedup_key, a.case_id], ['a21:churn', '9', '9']);
  assert.equal(a.text, 'Risco alto de cancelamento: Maria Teste · WhatsApp · final 1234\nMotivo: Cobrança em dobro\nFoi cobrado duas vezes e quer sair.\n'
    + 'Sinais: Quer cancelar ou sair; Problema de cobrança\n"quero cancelar"\nÚltimo sinal em 31/12/2026 13:00\nNenhuma mensagem foi enviada ao cliente.');
  for (const o of [{ severity: 'medium' }, { status: 'in_progress' }, { alerted_at: ago(0) }, { decided_by: 'Ana' }, { last_signal_at: ago(3.1) }]) assert.equal(alerts(o).length, 0, JSON.stringify(o));
  assert.equal(alerts({ last_signal_at: ago(15), signals: ['contact_drop', 'open_cases'] }).length, 1, 'silêncio é de hoje');
  assert.equal(C.churnAlerts({ workspace_id: 'WS1', cases: JSON.stringify([CASE]) }, NOW).length, 1);
  assert.ok(alerts({ justification: 'x'.repeat(5000) })[0].text.length <= 2900);
});

test('linha da planilha e status de pessoas', () => {
  const keys = S.SHEET_TABS.churn.columns.filter((c) => c.owner === 'system').map((c) => c.key);
  assert.deepEqual(Object.keys(C.churnRow(CASE)).filter((k) => !keys.includes(k)), []);
  const at = (o) => C.churnRow({ ...CASE, ...o }).situacao;
  assert.deepEqual([at({}), at({ severity: 'medium' }), at({ status: 'lost', decided_by: 'Ana' }), at({ status: 'resolved', decided_by: 'Ana' })], ['Na fila de retenção', 'Em observação', 'Cliente perdido, por Ana', 'Cliente mantido, por Ana']);
  const go = (o) => C.evaluateChurn([{ ...C.churnRow(CASE), ...o }], [CASE]);
  for (const [text, status] of [['em contato', 'in_progress'], ['Mantido', 'resolved'], ['PERDIDO', 'lost'], ['FALSO POSITIVO', 'false_positive']]) {
    assert.deepEqual(go({ status: text, responsavel: 'Ana' }).decisions, [{ id: '9', decision: status, by: 'Ana', note: '' }]);
  }
  assert.equal(go({ status: 'ABERTO', responsavel: 'Ana' }).decisions.length, 0);
  assert.match(go({ status: 'MANTIDO' }).notes['9'], /preencha o Responsável/);
  assert.match(go({ status: 'ok', responsavel: 'Ana' }).notes['9'], /EM CONTATO/);
  assert.match(go({ status: 'MANTIDO', responsavel: 'Ana', risco: 'Médio' }).notes['9'], /mudou/, 'o risco subiu enquanto a pessoa decidia');
  const e = go({ status: 'MANTIDO', responsavel: 'Ana' });
  assert.match(C.churnWrite('WS1', e, [CASE], []).rows[0].aviso, /outro caso aberto/);
  const w = C.churnWrite('WS1', e, [CASE], ['9']);
  assert.deepEqual([w.tab, w.rows[0].aviso], ['churn', '']);
  assert.equal(C.churnFailure('WS1', 'Gravar casos', { error: 'x' }, NOW).workflow.name, 'GPTM | ESTRATEGICO | CHURN | AVALIACAO');
});

const PROMPT = { instruction: fs.readFileSync(new URL('../../workflows/prompts/churn/v1.md', import.meta.url), 'utf8'), schema: JSON.parse(fs.readFileSync(new URL('../../workflows/prompts/churn/v1.schema.json', import.meta.url), 'utf8')) };
const PROMPTS = { churn: { v1: PROMPT } };
const talk = [{ id: 'R1', role: 'user', type: 'TEXT', text: 'quero cancelar', sent_at: ago(1) }, { id: 'R2', role: 'assistant', type: 'TEXT', text: 'quer mesmo cancelar?', sent_at: ago(1) }];
const call = (output) => {
  const state = A.prepareCall({ job_id: 1, workspace_id: 'WS1', job_type: 'churn', prompt_version: 'v1', task_enabled: true, analysis_allowed: true, analysis_workspace_id: 'WS1', analyst_agent_id: 'AN1', messages: talk }, PROMPTS, NOW);
  return A.evaluateCall(state, [{ ok: true, ref: state.context_id, data: { message: JSON.stringify(output) } }], PROMPTS, NOW);
};

test('resposta da IA: formato, voz do cliente e sinal sem prova', () => {
  const ok = { relationship: 'customer', signals: [sig('leaving', { evidence: [{ message_id: 'm1', quote: 'quero cancelar' }] })], mood_before: null, reason: null, justification: 'Pediu para cancelar.' };
  const r = call(ok);
  assert.equal(r.outcome, 'done', r.error);
  assert.deepEqual(r.output.signals[0].evidence, [{ message_id: 'R1', quote: 'quero cancelar' }]);
  assert.deepEqual(call({ ...ok, signals: [sig('leaving', { evidence: [{ message_id: 'm2', quote: 'quer mesmo cancelar' }] })] }).output.signals, [], 'fala da empresa não prova');
  assert.deepEqual(call({ ...ok, signals: [sig('leaving', { evidence: [{ message_id: 'm1', quote: 'vou processar' }] })] }).output.signals, []);
  for (const bad of [{ mood_before: 'triste' }, { relationship: null }, { signals: [sig('outro')] }, { extra: 1 }]) assert.equal(call({ ...ok, ...bad }).next, 'retry_call', JSON.stringify(bad));
  assert.ok(PROMPT.instruction.length < 3000, 'sobra espaço para uma conversa curta ir num pedido só');
});

test('casos do teste real: rótulos e conta funcionam', () => {
  const files = ['core/src/mask.js', 'core/src/actions.js', 'core/src/sheets.js', 'core/src/approvals.js', 'core/src/decisions.js', 'estrategico/src/churn.js', 'vendedor/src/testes-radar-casos.js', 'estrategico/src/testes-churn-casos.js'];
  const ctx = vm.createContext({ console });
  vm.runInContext(files.map((f) => fs.readFileSync(new URL(`../../workflows/${f}`, import.meta.url), 'utf8')).join('\n') + '\nglobalThis.T = { CHURN_CASES, scoreChurnCase, radarCaseJobs };', ctx);
  const { CHURN_CASES, scoreChurnCase, radarCaseJobs } = ctx.T;
  const jobs = radarCaseJobs({ job_type: 'churn' }, NOW, CHURN_CASES);
  assert.equal(new Set(CHURN_CASES.map((c) => c.id)).size, CHURN_CASES.length);
  const good = (c) => ({ relationship: (c.expect.rel || ['customer'])[0], signals: (c.expect.want || []).map((type) => ({ type, confidence: 0.9, evidence: [] })), mood_before: (c.expect.before || [null])[0], reason: null, justification: '' });
  CHURN_CASES.forEach((c, k) => {
    assert.deepEqual([...scoreChurnCase(c, jobs[k], { outcome: 'done', output: good(c) }).failed], [], c.id);
    assert.ok(scoreChurnCase(c, jobs[k], { outcome: 'done', output: { ...good(c), signals: ['leaving', 'billing', 'competitor'].map((type) => ({ type, confidence: 0.9, evidence: [] })) } }).failed.length, `${c.id}: anotar tudo tem de reprovar`);
    assert.equal(scoreChurnCase(c, jobs[k], { outcome: 'failed', error: 'x' }).failed.length, 1);
  });
  const mood = jobs[CHURN_CASES.findIndex((c) => c.id === 'humor-piorou')].messages;
  assert.ok(new Date(mood[0].sent_at) < new Date(mood[2].sent_at) && new Date(mood[2].sent_at) - new Date(mood[0].sent_at) > 10 * 86400000, 'dias diferentes');
});
