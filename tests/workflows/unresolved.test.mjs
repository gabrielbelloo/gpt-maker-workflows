// Testes (mock) do detector de problemas não resolvidos: workflows/atendente/src/unresolved.js (D-076). Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../../workflows/atendente/src/unresolved.js');
const A = require('../../workflows/core/src/analyst.js');
const S = require('../../workflows/core/src/sheets.js');

const NOW = Date.UTC(2026, 11, 30, 18, 0);
const ev = (quote, id = 'M1') => [{ message_id: id, quote }];
const answer = (o) => ({ subject: 'Agente parado', outcome: 'unresolved', pending: 'none', severity: 'medium', justification: 'O agente parou e ninguém resolveu.', dissatisfaction: [], repeats: null, confidence: 0.9, evidence: ev('meu agente parou'), ...o });
const job = (o, facts) => ({ output: answer(o), last_role: 'assistant', customer_message_ids: ['M1', 'M3'], transferred: false, human_replied: false, previous_ids: [], ...facts });
const signals = (o, facts) => U.unresolvedCase(job(o, facts)).signals;
const CASE = {
  case_id: 7, status: 'open', severity: 'high', signals: ['unanswered', 'returned'], topic: 'Agente parado', justification: 'O agente parou e ninguém resolveu.', evidence: ev('meu agente parou'),
  created_at: '2026-12-30T17:30:00Z', ended_at: '2026-12-30T17:00:00Z', repeats_ended_at: '2026-12-28T15:00:00Z', alerted_at: null, decided_by: null, agent_name: 'Suporte',
  contact: { name: 'Maria Teste', tail: '1234', channels: ['Z_API'] },
};

test('cada sinal vem do fato certo', () => {
  assert.deepEqual(signals({ pending: 'company' }, { last_role: 'user' }), ['unanswered']);
  assert.deepEqual(signals({ pending: 'none' }, { last_role: 'user' }), ['no_solution'], '"obrigado" por último não é falta de resposta');
  assert.deepEqual(signals({ pending: 'company' }), ['closed_pending']);
  assert.deepEqual(signals({ pending: 'customer' }), ['closed_pending']);
  assert.deepEqual(signals({}, { transferred: true }), ['no_human_reply']);
  assert.deepEqual(signals({}, { transferred: true, human_replied: true }), ['no_solution']);
  assert.deepEqual(signals({ dissatisfaction: [{ evidence: ev('péssimo', 'M3') }] }), ['dissatisfaction']);
  assert.deepEqual(signals({ dissatisfaction: [{ evidence: ev('que péssimo, sinto muito', 'M2') }] }), ['no_solution'], 'só vale na voz do cliente');
  assert.deepEqual(signals({ repeats: 'I0' }, { previous_ids: ['I0'] }), ['returned']);
  assert.deepEqual(signals({ repeats: 'I9' }, { previous_ids: ['I0'] }), ['no_solution'], 'atendimento que não é da pessoa ou da semana');
});

test('quando abre caso', () => {
  const open = (o, facts) => U.unresolvedCase(job(o, facts)).open;
  assert.equal(open({ outcome: 'resolved', dissatisfaction: [{ evidence: ev('demorou', 'M3') }] }, { transferred: true, last_role: 'user' }), false, 'resolvido encerra a questão');
  assert.equal(open({ outcome: 'no_request' }), false);
  assert.equal(open({ outcome: 'no_request', pending: 'customer' }), false, 'venda que esfriou não é problema');
  assert.equal(open({ outcome: 'no_request' }, { transferred: true }), true, 'pediu uma pessoa e ninguém veio');
  assert.equal(open({ outcome: 'no_request', repeats: 'I0' }, { previous_ids: ['I0'] }), false);
  assert.equal(open({ evidence: [] }), false, 'sem trecho, sem caso');
  assert.equal(open({ evidence: [] }, { transferred: true }), true, 'a transferência sem resposta é fato do banco');
  assert.equal(U.unresolvedCase({ output: null }), null);
  assert.equal(U.unresolvedCase({ output: 'não é json' }), null);
});

test('dados pessoais são mascarados e os trechos não se repetem', () => {
  const c = U.unresolvedCase(job({ subject: 'Falar com 11 98765-4321', justification: 'Pediu retorno em maria@exemplo.com', evidence: ev('péssimo', 'M3'), dissatisfaction: [{ evidence: ev('péssimo', 'M3') }] }, { previous_ids: '["I0"]', customer_message_ids: '["M3"]' }));
  assert.ok(!/98765|maria@/.test(JSON.stringify(c)), JSON.stringify(c));
  assert.equal(c.evidence.length, 1);
  assert.deepEqual([c.severity, c.repeats, c.signals], ['medium', null, ['dissatisfaction']]);
  assert.equal(U.unresolvedCase(job({ subject: ' ', justification: '' })).topic, 'Sem assunto');
  assert.equal(U.unresolvedCase(JSON.parse(JSON.stringify(job({}), (k, v) => (k === 'output' ? JSON.stringify(v) : v)))).open, true, 'jsonb como texto');
});

test('alerta: só grave, aberto, recente e uma vez', () => {
  const alerts = (o) => U.caseAlerts({ workspace_id: 'WS1', cases: [{ ...CASE, ...o }] }, NOW);
  const [a] = alerts({});
  assert.deepEqual([a.source, a.dedup_key, a.case_id], ['a4:caso', '7', '7']);
  assert.equal(a.text, 'Atendimento encerrado sem solução (grave): Maria Teste · WhatsApp · final 1234\nAssunto: Agente parado\nO agente parou e ninguém resolveu.\n'
    + 'Sinais: Última mensagem do cliente sem resposta; Voltou com o mesmo assunto (atendimento de 28/12)\n"meu agente parou"\nEncerrado em 30/12/2026 14:00');
  for (const o of [{ severity: 'medium' }, { status: 'in_progress' }, { alerted_at: '2026-12-30T17:31:00Z' }, { ended_at: '2026-12-29T17:59:00Z' }]) assert.equal(alerts(o).length, 0, JSON.stringify(o));
  assert.equal(U.caseAlerts({ workspace_id: 'WS1', cases: JSON.stringify([CASE]) }, NOW).length, 1);
  assert.ok(alerts({ justification: 'x'.repeat(5000) })[0].text.length <= 2900);
});

test('linha da planilha usa só colunas da aba e status de pessoas', () => {
  const keys = S.SHEET_TABS.unresolved.columns.filter((c) => c.owner === 'system').map((c) => c.key);
  const row = U.caseRow({ ...CASE, status: 'resolved', decided_by: 'Ana' });
  assert.deepEqual(Object.keys(row).filter((k) => !keys.includes(k)), []);
  assert.deepEqual([row.gravidade, row.situacao, row.aberto_em, row.trechos], ['Grave', 'Resolvido, por Ana', '30/12/2026 14:30', '"meu agente parou"']);
  const line = (o) => ({ ...U.caseRow(CASE), ...o });
  const go = (o) => U.evaluateCases([line(o)], [CASE]);
  for (const [text, status] of [['em tratamento', 'in_progress'], ['Resolvido', 'resolved'], ['FALSO POSITIVO', 'false_positive']]) {
    assert.deepEqual(go({ status: text, responsavel: 'Ana' }).decisions, [{ id: '7', decision: status, by: 'Ana', note: '' }]);
  }
  assert.equal(go({ status: 'ABERTO', responsavel: 'Ana' }).decisions.length, 0, 'já está aberto');
  assert.match(go({ status: 'RESOLVIDO' }).notes['7'], /preencha o Responsável/);
  assert.match(go({ status: 'pronto', responsavel: 'Ana' }).notes['7'], /EM TRATAMENTO/);
  assert.match(go({ status: 'RESOLVIDO', responsavel: 'Ana', cliente: 'Outra pessoa' }).notes['7'], /mudou/);
  const w = U.caseWrite('WS1', go({ status: 'RESOLVIDO', responsavel: 'Ana' }), [CASE], []);
  assert.deepEqual([w.tab, w.rows[0].aviso], ['unresolved', 'Status não aplicado: tente de novo.']);
  assert.equal(U.caseWrite('WS1', go({ status: 'RESOLVIDO', responsavel: 'Ana' }), [CASE], ['7']).rows[0].aviso, '');
});

test('resumo semanal', () => {
  const week = { workspace_id: 'WS1', week_start: '2026-12-21', week_end: '2026-12-27', analyzed: '8', previous_analyzed: '5', previous_cases: '2', cases: JSON.stringify([
    { severity: 'high', status: 'open', signals: ['unanswered', 'dissatisfaction'], topic: 'Cobrança' }, { severity: 'low', status: 'resolved', signals: ['closed_pending'], topic: 'cobrança ' },
    { severity: 'medium', status: 'false_positive', signals: ['unanswered'], topic: null }, { severity: 'low', status: 'in_progress', signals: ['no_solution'], topic: 'Senha' }]) };
  const w = U.caseWeek(week), row = w.rows[0];
  assert.deepEqual(Object.keys(row).filter((k) => !S.SHEET_TABS.unresolved_weeks.columns.some((c) => c.key === k)), []);
  assert.deepEqual(row, { semana: '2026-12-21', periodo: '21/12 a 27/12', atendimentos: 8, casos: 4, percentual: 50, semana_anterior: 2, graves: 1, medios: 1, leves: 2,
    sinais: 'Última mensagem do cliente sem resposta: 2\nCliente insatisfeito: 1\nEncerrado com algo pendente: 1\nTerminou sem solução: 1', assuntos: 'Cobrança: 2\nSenha: 1', pendentes: 2, resolvidos: 1, falsos: 1 });
  assert.equal(U.caseWeek({ ...week, previous_analyzed: 0 }).rows[0].semana_anterior, null, 'sem semana para comparar');
  assert.equal(U.caseWeek({ ...week, analyzed: 0 }), null);
  assert.equal(U.caseWeek({ ...week, cases: [] }).rows[0].casos, 0, 'semana boa também aparece');
});

test('abas novas não repetem número nem nome', () => {
  const tabs = Object.values(S.SHEET_TABS);
  assert.equal(new Set(tabs.map((t) => t.sheet_id)).size, tabs.length);
  assert.equal(new Set(tabs.map((t) => t.title)).size, tabs.length);
});

const read = (f) => fs.readFileSync(new URL(`../../workflows/${f}`, import.meta.url), 'utf8');
const PROMPTS = { unresolved: { v1: { instruction: read('prompts/unresolved/v1.md'), schema: JSON.parse(read('prompts/unresolved/v1.schema.json')) } } };

test('instruções: contexto, exemplo do formato e resposta validada', () => {
  const messages = [{ id: 'REAL1', role: 'user', type: 'TEXT', text: 'meu agente parou', sent_at: '2026-12-30T10:00:00Z' }, { id: 'REAL2', role: 'assistant', type: 'TEXT', text: 'vou verificar', sent_at: '2026-12-30T10:01:00Z' }];
  const base = { job_id: 1, workspace_id: 'WS1', job_type: 'unresolved', prompt_version: 'v1', analysis_workspace_id: 'WS1', analyst_agent_id: 'AG', task_enabled: true, analysis_allowed: true, messages,
    record: { previous_services: [{ id: 'I0', date: '2026-12-28', subject: 'Agente parado', outcome: 'resolved' }] }, task_rules: { severe_when: ['agente parado'], outro: 'não vai' } };
  const call = A.prepareCall(base, PROMPTS, NOW);
  assert.equal(call.next, 'call');
  const sent = [...call.client_parts, call.client_input].map((c) => c.body.prompt).join('\n');
  assert.match(sent, /"severe_when":\["agente parado"\],"record":\{"previous_services":\[\{"id":"I0"/);
  assert.ok(!sent.includes('não vai'));
  const reply = (o) => A.checkEvidence(answer({ evidence: ev('vou verificar', 'm2'), ...o }), call.id_map, call.texts);
  assert.deepEqual(A.validateSchema(answer({ evidence: ev('x', 'm1') }), PROMPTS.unresolved.v1.schema), []);
  assert.deepEqual(reply({}).output.evidence, ev('vou verificar', 'REAL2'), 'trecho da empresa também prova');
  const mixed = reply({ dissatisfaction: [{ evidence: ev('inventado', 'm1') }, { evidence: ev('meu agente parou', 'm1') }] });
  assert.deepEqual([mixed.ok, mixed.output.dissatisfaction.length, mixed.dropped], [true, 1, 1]);
  for (const o of [{ outcome: 'talvez' }, { severity: 'grave' }, { extra: 1 }]) assert.ok(A.validateSchema(answer(o), PROMPTS.unresolved.v1.schema).length, JSON.stringify(o));
});

test('casos do teste real: a régua aprova o certo e reprova o errado', () => {
  const box = { module: undefined, require, console };
  vm.createContext(box);
  for (const f of ['core/src/mask.js', 'core/src/actions.js', 'core/src/sheets.js', 'core/src/approvals.js', 'core/src/decisions.js', 'atendente/src/unresolved.js', 'vendedor/src/testes-radar-casos.js', 'atendente/src/testes-nao-resolvidos-casos.js']) vm.runInContext(read(f), box);
  vm.runInContext('this.C = UNRESOLVED_CASES; this.jobs = radarCaseJobs({}, Date.now(), UNRESOLVED_CASES); this.score = scoreUnresolvedCase;', box);
  assert.equal(new Set(box.C.map((c) => c.id)).size, 20);
  box.C.forEach((c, k) => {
    const j = box.jobs[k], e = c.expect, mine = j.messages.find((m) => m.role === 'user'), last = j.messages[j.messages.length - 1];
    const right = answer({ outcome: e.open ? 'unresolved' : 'resolved', pending: !e.open ? 'none' : last.role === 'user' || (e.severity || [])[0] !== 'low' ? 'company' : 'customer', severity: (e.severity || ['medium'])[0],
      dissatisfaction: (e.signals || []).includes('dissatisfaction') ? [{ evidence: ev('x', mine.id) }] : [], repeats: (e.signals || []).includes('returned') ? 'ATENDIMENTOANTERIOR01' : null, evidence: ev(mine.text, mine.id) });
    assert.deepEqual([...box.score(c, j, { outcome: 'done', output: right }).failed], [], c.id);
    assert.ok(box.score(c, j, { outcome: 'done', output: answer({ outcome: e.open ? 'resolved' : 'unresolved' }) }).failed.length > 0, c.id);
    assert.match(box.score(c, j, { outcome: 'failed', error: 'x' }).failed[0], /sem resposta válida/);
  });
});
