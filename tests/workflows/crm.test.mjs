// Testes de workflows/vendedor/src/crm.js (mock, dados fictícios). Uso: node --test tests/workflows/crm.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../../workflows/vendedor/src/crm.js');
const S = require('../../workflows/core/src/sheets.js');
const A = require('../../workflows/core/src/analyst.js');

const NOW = Date.parse('2026-12-30T15:00:00Z');
const T = (min) => new Date(NOW - min * 60000).toISOString();
const MSG = { M1: { role: 'user', sent_at: T(60) }, M2: { role: 'user', sent_at: T(30) }, E1: { role: 'assistant', sent_at: T(20) } };
const ex = (field, value, confidence = 0.9, ...ids) => ({ field, value, confidence, evidence: (ids.length ? ids : ['M1']).map((id) => ({ message_id: id, quote: `trecho ${id}` })) });
const job = (fields, o = {}) => ({ opportunity_id: 12, output: { fields }, rules: { intent: { products: ['Agente Essencial', 'Agente Pro'] } }, fields: null, suggestions: null, messages: MSG, ...o });
const ai = (value, said = T(60)) => ({ value, source: 'ai', said_at: said, updated_at: T(50), purged: false });
const human = (value, at = T(45)) => ({ value, source: 'human', said_at: null, updated_at: at, purged: false });
const plan = (fields, o) => { const p = C.crmPlan(job(fields, o)); return { w: p.writes.map((x) => [x.field, x.value]), s: p.suggestions.map((x) => [x.field, x.value]) }; };

test('confiança a partir do mínimo grava; abaixo vira sugestão', () => {
  assert.deepEqual(plan([ex('budget', 'até 500', 0.8), ex('deadline', 'janeiro', 0.79)]), { w: [['budget', 'até 500']], s: [['deadline', 'janeiro']] });
  const own = { rules: { crm_extract: { min_confidence: 0.95 } } };
  assert.deepEqual(plan([ex('budget', 'até 500', 0.9)], own), { w: [], s: [['budget', 'até 500']] });
  for (const bad of [0.2, 1.5, '0.6', null]) assert.equal(C.crmRules({ crm_extract: { min_confidence: bad } }).min_confidence, 0.8);
});

test('campo editado por uma pessoa nunca entra na gravação', () => {
  const fields = { budget: human('até 800') };
  assert.deepEqual(plan([ex('budget', 'até 500', 1, 'M1')], { fields }), { w: [], s: [] }, 'dito antes da edição: a pessoa já sabia');
  assert.deepEqual(plan([ex('budget', 'até 900', 1, 'M2')], { fields }), { w: [], s: [['budget', 'até 900']] }, 'dito depois: só sugestão');
  assert.deepEqual(plan([ex('budget', 'até 900', 1, 'M2')], { fields: { budget: human('até 800', T(30)) } }).s, [], 'dito no mesmo instante da edição não conta como novidade');
  assert.deepEqual(plan([ex('budget', 'até 900', 1, 'M2')], { fields: { budget: human(null) } }).s, [['budget', 'até 900']], 'apagado por uma pessoa também é dela');
  assert.deepEqual(plan([ex('budget', 'até 900', 1, 'M2')], { fields: { budget: { ...human(null), purged: true } } }).w, [['budget', 'até 900']], 'expurgado pela retenção volta a aceitar');
});

test('a IA troca o próprio valor só por informação igual ou mais nova', () => {
  assert.deepEqual(plan([ex('budget', 'até 800', 0.9, 'M2')], { fields: { budget: ai('até 500') } }).w, [['budget', 'até 800']]);
  assert.deepEqual(plan([ex('budget', 'até 500', 0.9, 'M1')], { fields: { budget: ai('até 800', T(30)) } }), { w: [], s: [] });
  assert.deepEqual(plan([ex('budget', 'Até 800!', 0.9, 'M2')], { fields: { budget: ai('até  800') } }), { w: [], s: [] }, 'mesmo texto não é mudança');
  assert.deepEqual(plan([], { fields: { budget: ai('até 800') } }), { w: [], s: [] }, 'o que não aparece não apaga');
});

test('sugestão pendente igual ou já recusada não se repete', () => {
  const s = (status) => ({ suggestions: [{ field: 'budget', value: 'uns 500', status }] });
  assert.deepEqual(plan([ex('budget', 'Uns 500', 0.5)], s('pending')).s, []);
  assert.deepEqual(plan([ex('budget', 'Uns 500', 0.5)], s('rejected')).s, []);
  assert.deepEqual(plan([ex('budget', 'uns 700', 0.5)], s('rejected')).s, [['budget', 'uns 700']]);
  assert.deepEqual(plan([ex('need', 'uns 500', 0.5)], s('rejected')).s, [['need', 'uns 500']], 'a recusa vale só para o campo');
});

test('evidência: só do cliente, menos em compromissos, e a mais recente', () => {
  assert.deepEqual(plan([ex('budget', '697', 1, 'E1'), ex('commitments', 'enviar a proposta', 1, 'E1'), ex('need', 'x', 1, 'SUMIU')]), { w: [['commitments', 'enviar a proposta']], s: [] });
  const w = C.crmPlan(job([ex('budget', 'até 800', 0.9, 'M1', 'E1', 'M2')])).writes[0];
  assert.deepEqual([w.evidence_message_id, w.evidence_quote, w.said_at], ['M2', 'trecho M2', T(30)]);
});

test('valor: nome da lista, data brasileira, dado pessoal mascarado e campo repetido', () => {
  const v = (field, value) => C.crmExtracted({ fields: [ex(field, value)] }, ['Agente Pro'], MSG)[field].value;
  assert.equal(v('product', 'agente pró; site novo'), 'Agente Pro; site novo');
  assert.equal(v('deadline', 'até 2027-01-15'), 'até 15/01/2027');
  assert.equal(v('commitments', 'ligar para 11 90000-1234 ou a@b.com'), 'ligar para [telefone] ou [email]');
  const two = C.crmExtracted({ fields: [ex('objections', 'achou caro', 0.9, 'M1'), ex('objections', 'falta sócio', 0.6, 'M2'), ex('objections', 'Achou caro', 0.1)] }, [], MSG).objections;
  assert.deepEqual([two.value, two.confidence, two.evidence_message_id], ['achou caro; falta sócio', 0.6, 'M2']);
  assert.deepEqual(C.crmExtracted({ fields: [ex('constructor', 'x'), ex('budget', '  ')] }, [], MSG), {});
  assert.deepEqual(C.crmExtracted(null, [], MSG), {});
});

test('sem oportunidade aberta não há plano', () => {
  assert.equal(C.crmPlan(job([ex('budget', '1')], { opportunity_id: null })), null);
});

// ---------------- planilha ----------------
const X = { id: '12:budget', opportunity_id: 12, field: 'budget', opened_at: T(600), contact: { name: 'Maria Teste', tail: '1234', channels: ['Z_API'] }, value: 'até 500', source: 'ai', confidence: 0.92,
  evidence_quote: 'tenho até 500', said_at: T(60), updated_by: 'ai', updated_at: T(50), suggestion: { id: 7, value: 'até 800', confidence: 0.6, evidence_quote: 'talvez 800' } };
const item = (o = {}) => ({ ...X, ...o });
const line = (o = {}, x = X) => ({ ...C.crmRow(x), decisao: '', valor_correto: '', responsavel: 'Ana', observacao: '', aviso: '', ...o });
const judge = (o, x = X) => { const e = C.evaluateCrm([line(o, x)], [x]); return { d: e.decisions.map((k) => [k.decision, k.value, k.by, k.suggestion_id]), note: e.notes[x.id], clear: e.clear }; };

test('linha: só colunas da aba, origem e sugestão legíveis, sem telefone inteiro', () => {
  const columns = S.SHEET_TABS.crm.columns, row = C.crmRow(X);
  assert.deepEqual(Object.keys(row).filter((k) => !columns.some((c) => c.key === k && c.owner === 'system')), []);
  assert.deepEqual([row.campo, row.origem, row.confianca, row.cliente], ['Orçamento', 'IA, confiança 92%', '60%', 'Maria Teste · WhatsApp · final 1234']);
  assert.match(C.crmRow(item({ source: 'human', updated_by: 'Ana' })).origem, /^Pessoa: Ana, /);
  assert.match(C.crmRow(item({ source: 'human', updated_by: 'Ana', value: null })).origem, /^Apagado por Ana, /);
  assert.equal(C.crmRow(item({ value: null, source: null, confidence: null, said_at: null, updated_at: null, suggestion: null })).origem, '');
});

test('decisões: aceitar, recusar, corrigir e apagar', () => {
  assert.deepEqual(judge({ decisao: 'aceitar' }).d, [['accept', '', 'Ana', '7']]);
  assert.deepEqual(judge({ decisao: 'RECUSAR' }).d, [['reject', '', 'Ana', '7']]);
  assert.deepEqual(judge({ decisao: 'CORRIGIR', valor_correto: ' até 1.000 ' }).d, [['correct', 'até 1.000', 'Ana', '7']]);
  assert.deepEqual(judge({ decisao: 'APAGAR' }).d, [['clear', '', 'Ana', '7']]);
});

test('decisões incompletas avisam o que falta e não valem', () => {
  assert.equal(judge({ decisao: 'CORRIGIR' }).note, 'Preencha o Valor correto.');
  assert.match(judge({ decisao: 'CORRIGIR', valor_correto: 'x'.repeat(501) }).note, /mais de 500/);
  assert.match(judge({ decisao: 'ACEITAR' }, item({ suggestion: null })).note, /Não há sugestão/);
  assert.match(judge({ decisao: 'APAGAR' }, item({ value: null, source: null })).note, /Não há valor/);
  assert.match(judge({ decisao: 'ACEITAR', responsavel: '' }).note, /Responsável/);
  assert.match(judge({ decisao: 'TALVEZ' }).note, /ACEITAR, RECUSAR/);
  for (const o of [{ decisao: 'CORRIGIR' }, { decisao: 'ACEITAR', responsavel: '' }]) assert.deepEqual([judge(o).d, judge(o).clear], [[], []]);
});

test('cada decisão confere só o que a pessoa precisava ver', () => {
  assert.deepEqual(judge({ decisao: 'ACEITAR', sugestao: 'até 5.000' }), { d: [], note: 'A linha mudou e já foi atualizada. Confira e decida de novo.', clear: ['12:budget'] });
  assert.equal(judge({ decisao: 'APAGAR', valor: 'outro' }).d.length, 0);
  assert.equal(judge({ decisao: 'CORRIGIR', valor_correto: '900', valor: 'outro', sugestao: 'outra' }).d.length, 1, 'quem corrige já diz o valor certo');
  assert.equal(judge({ decisao: 'CORRIGIR', valor_correto: '900', cliente: 'Outra pessoa' }).d.length, 0);
});

test('decisão já aplicada, mas ainda na planilha, só é limpa', () => {
  const done = (o, x) => { const r = judge(o, x); assert.deepEqual(r, { d: [], note: undefined, clear: ['12:budget'] }); };
  done({ decisao: 'ACEITAR', sugestao: 'até 800' }, item({ value: 'até 800', source: 'human', suggestion: null }));
  done({ decisao: 'RECUSAR', sugestao: 'até 800' }, item({ suggestion: null }));
  done({ decisao: 'CORRIGIR', valor_correto: '900' }, item({ value: '900', source: 'human', suggestion: null }));
  done({ decisao: 'APAGAR', valor: 'até 500' }, item({ value: null, source: 'human' }));
});

test('gravação: decisão aplicada sai da planilha; a recusada pelo banco fica com aviso', () => {
  const e = C.evaluateCrm([line({ decisao: 'ACEITAR' }), { ...line({}), field_id: '9:need' }], [X]);
  const ok = C.crmWrite('WS1', e, [X], ['12:budget']), no = C.crmWrite('WS1', e, [X], []);
  assert.deepEqual([ok.tab, ok.rows[0]._clear, ok.rows[0].aviso, ok.delete_keys], ['crm', ['decisao'], 'Decisão aplicada.', ['9:need']]);
  assert.deepEqual([no.rows[0]._clear, no.rows[0].aviso], [undefined, 'Decisão não aplicada: confira a linha e tente de novo.']);
  assert.equal(S.sheetPrepare(ok, { status: 'active', config: { sheets: { spreadsheet_id: 'planilha-ficticia-0001' } } }).ok, undefined, 'pedido aceito pela saída');
});

test('instruções: produtos e registro atual vão ao modelo; o resto da configuração, não', () => {
  const schema = require('../../workflows/prompts/crm_extract/v1.schema.json');
  const base = { job_id: 1, workspace_id: 'WS1', job_type: 'crm_extract', task_enabled: true, analysis_allowed: true, prompt_version: 'v1', analysis_workspace_id: 'WS1', analyst_agent_id: 'AG1',
    messages: [{ id: 'M1', role: 'user', type: 'TEXT', text: 'tenho até 500', sent_at: T(5) }], task_rules: { products: ['Agente Pro'], hot_score: 71 } };
  const call = (record) => A.prepareCall({ ...base, record }, { crm_extract: { v1: { instruction: 'x', schema } } }, NOW).client_input.body.prompt;
  assert.match(call({ budget: 'até 400' }), /Agente Pro.*até 400/);
  assert.match(call(null), /"record":\{\}/);
  assert.doesNotMatch(call('{"budget":"até 400"}'), /hot_score/);
});

test('casos do teste real: pedidos válidos para o analista e correção que distingue certo de errado', () => {
  const R = require('../../workflows/vendedor/src/testes-radar-casos.js');
  Object.assign(globalThis, { crmExtracted: C.crmExtracted, MIN_CONFIDENCE: 0.8, crmNorm: (s) => String(s).toLowerCase(), caseText: (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() });
  const { CRM_CASES, scoreCrmCase } = require('../../workflows/vendedor/src/testes-crm-casos.js');
  const schema = require('../../workflows/prompts/crm_extract/v1.schema.json');
  const jobs = R.radarCaseJobs({ job_type: 'crm_extract', workspace_id: 'WS1', prompt_version: 'v1', analysis_workspace_id: 'WS1', analyst_agent_id: 'AG1' }, NOW, CRM_CASES);
  for (const j of jobs) assert.equal(A.prepareCall(j, { crm_extract: { v1: { instruction: 'x', schema } } }, NOW).next, 'call');
  const k = CRM_CASES.findIndex((c) => c.id === 'nada-mudou'), e = (field, value) => ({ field, value, confidence: 0.9, evidence: [{ message_id: 'nada-mudou-1', quote: 'x' }] });
  const score = (...fields) => scoreCrmCase(CRM_CASES[k], jobs[k], { outcome: 'done', output: { fields } }).failed.length;
  assert.equal(score(e('product', 'Agente Essencial'), e('budget', 'até 500 por mês')), 0);
  assert.equal(score(e('product', 'Agente Essencial'), e('budget', 'R$ 500 mensais'), e('deadline', 'hoje')), 2);
  assert.equal(scoreCrmCase(CRM_CASES[k], jobs[k], { outcome: 'failed', error: 'x' }).failed.length, 1);
});
