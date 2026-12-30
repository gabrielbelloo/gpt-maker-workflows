// Testes de workflows/vendedor/src/recovery.js e da conferência antes do envio (core/src/actions.js). Mock, dados fictícios.
// Uso: node --test tests/workflows/recovery.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../../workflows/vendedor/src/recovery.js');
const A = require('../../workflows/core/src/actions.js');
const S = require('../../workflows/core/src/sheets.js');
const N = require('../../workflows/core/src/analyst.js');

const WS = 'WSFICTICIO';
const TALK = [{ id: 'M1', role: 'user', text: 'quanto custa o Agente Pro pra minha clínica?' }, { id: 'E1', role: 'assistant', text: 'O Agente Pro sai por R$ 1.200,00 por mês.' }, { id: 'M2', role: 'user', text: 'vou pensar' }];
const TEXT = 'Oi! Ficou alguma dúvida sobre o Agente Pro para a sua clínica?';
const ev = (id) => [{ message_id: id, quote: `trecho ${id}` }];
const out = (o = {}) => ({ action: 'send', message: TEXT, reason: 'Parou depois do preço.', confidence: 0.9, evidence: ev('M2'), ...o });
const ON = { intent: { products: ['Agente Pro'] }, recovery_draft: { send_enabled: true } };
const job = (o = {}) => ({ attempt_id: '7', workspace_id: WS, job_status: 'done', output: out(), rules: ON, shadow_mode: false, chat_id: 'CH-1', chat_type: 'Z_API', messages: TALK, record: null, revoked: null, ...o });
const plan = (o) => R.recoveryPlan(job(o));

test('rascunho bom vira pedido de aprovação, nunca envio direto', () => {
  const p = plan();
  assert.equal(p.status, 'proposed');
  assert.equal(p.message, TEXT);
  assert.equal(p.action.requires_approval, true);
  assert.equal(p.action.idempotency_key, 'msg:recovery:7');
  assert.deepEqual(p.action.payload, { method: 'POST', path: '/v2/chat/CH-1/send-message', body: { message: TEXT } });
  assert.equal(p.action.expires_minutes, 4320);
});

test('sem as duas chaves de envio, só modo sombra', () => {
  for (const o of [{ shadow_mode: true }, { shadow_mode: undefined }, { shadow_mode: null }, { rules: { intent: ON.intent } }, { rules: { recovery_draft: { send_enabled: 'true' } } }, { rules: null }]) {
    const p = plan(o);
    assert.equal(p.status, 'shadow', JSON.stringify(o)); assert.equal(p.action, null); assert.equal(p.message, TEXT);
  }
});

test('canal sem envio automático vira abordagem manual', () => {
  for (const chat_type of ['CLOUD_API', 'INSTAGRAM', 'WIDGET', null]) { const p = plan({ chat_type }); assert.equal(p.status, 'manual'); assert.equal(p.action, null); assert.equal(p.message, TEXT); }
  assert.equal(plan({ chat_type: 'WHATSAPP' }).status, 'proposed');
  assert.equal(plan({ chat_type: 'TELEGRAM', rules: { recovery_draft: { send_enabled: true, channel_types: ['TELEGRAM'] } } }).status, 'proposed');
  assert.equal(plan({ chat_id: 'id com espaço' }).status, 'manual', 'chat que o serviço não aceitaria');
});

test('esperar, parar e resposta inválida nunca geram mensagem', () => {
  assert.deepEqual([plan({ output: out({ action: 'wait', message: null, reason: 'Marcou para janeiro.' }) })].map((p) => [p.status, p.reason, p.message, p.action]), [['waiting', 'Marcou para janeiro.', null, null]]);
  const stop = plan({ output: out({ action: 'stop', message: null, evidence: ev('M2') }) });
  assert.equal(stop.status, 'stopped'); assert.deepEqual(stop.opt_out, { message_id: 'M2', quote: 'trecho M2', by: 'ai' });
  const weak = plan({ output: out({ action: 'stop', message: null, evidence: ev('E1') }) });
  assert.equal(weak.status, 'failed', 'pedido de não contato precisa da mensagem do cliente'); assert.equal(weak.opt_out, null);
  for (const o of [{ job_status: 'failed', output: null }, { job_status: 'skipped' }, { job_status: null }, { output: null }, { output: 'x' }, { output: out({ action: 'enviar' }) }]) assert.equal(plan(o).status, 'failed', JSON.stringify(o));
  assert.equal(plan({ output: JSON.stringify(out()), messages: JSON.stringify(TALK), rules: JSON.stringify(ON), shadow_mode: 'false' }).status, 'proposed', 'JSON em texto, como o banco pode devolver');
});

test('pedido de não contato na conversa vale mais que a IA', () => {
  const messages = [...TALK, { id: 'M3', role: 'user', text: 'Não me mande mais mensagem, meu fone é 44 99999-0000' }];
  const p = plan({ messages });
  assert.equal(p.status, 'stopped'); assert.equal(p.opt_out.message_id, 'M3'); assert.equal(p.opt_out.by, 'rule'); assert.equal(p.message, null);
  assert.ok(!p.opt_out.quote.includes('99999'), 'telefone mascarado');
  assert.equal(plan({ messages, job_status: 'failed', output: null }).status, 'stopped', 'mesmo quando a IA falha');
  assert.equal(plan({ messages: [...TALK, { id: 'E2', role: 'assistant', text: 'Se não quiser mais receber, escreva "descadastrar"' }] }).status, 'proposed', 'texto da empresa não conta');
  assert.equal(plan({ messages, revoked: ['M3'] }).status, 'proposed', 'uma pessoa já liberou esta mensagem');
  const again = plan({ messages, revoked: ['M3'], output: out({ action: 'stop', message: null, evidence: ev('M3') }) });
  assert.equal(again.status, 'stopped'); assert.equal(again.opt_out, null, 'a IA não refaz o bloqueio que uma pessoa desfez');
});

test('frases de não contato e frases comuns de venda', () => {
  for (const t of ['Não quero mais receber mensagens', 'nao me mande mais mensagem', 'para de me mandar mensagem', 'Pare com essas mensagens!', 'me tira da lista', 'me remove da sua lista por favor', 'quero me descadastrar',
    'parem de me ligar', 'não me procurem', 'pode parar de mandar', 'apaga meu número', 'vou bloquear', 'isso é spam', 'não desejo receber propaganda', 'não quero ser contatado', 'não quero que me liguem', 'não quero mais contato']) assert.equal(R.asksToStop(t), true, t);
  for (const t of ['me tira uma dúvida', 'não me incomoda pagar 500', 'quero parar de ligar pra cada cliente na mão', 'não quero receber ligação, prefiro whatsapp', 'não quero mais perder venda', 'dá pra excluir contato repetido?', 'vou pensar',
    'não quero agora', 'não me mandou o preço', 'para mandar mensagem precisa pagar?', 'quero um agente que não mande mais de uma mensagem', 'dá pra apagar os dados do cliente?', '', null]) assert.equal(R.asksToStop(t), false, String(t));
});

test('rascunho só cita o que existe', () => {
  const bad = (message, o = {}) => plan({ output: out({ message }), ...o });
  for (const [m, why] of [['Oi! O Agente Pro agora sai por R$ 900 por mês, vamos fechar?', /número/], ['Oi! Consigo um desconto no Agente Pro, vamos fechar?', /promoção/], ['Oi! São as últimas vagas do Agente Pro, vamos fechar?', /promoção/],
    ['Oi [nome], ficou alguma dúvida sobre o Agente Pro?', /campo/], ['Oi {{nome}}, ficou alguma dúvida sobre o Agente?', /campo/], ['Oi! Veja mais em agentepro.com.br e me diga?', /link/], ['Oi! Escreva para vendas@empresa.x, combinado?', /link/],
    ['Oi, tudo bem?', /curta/], ['a'.repeat(501), /mais de 500/], [null, /curta/]]) {
    const p = bad(m); assert.equal(p.status, 'failed', String(m)); assert.match(p.reason, why); assert.equal(p.message, null); assert.equal(p.action, null);
  }
  assert.equal(bad('Oi! Ainda faz sentido o Agente Pro por 1200 por mês?').status, 'proposed', 'mesmo número, outro formato');
  assert.equal(bad('Oi! O desconto que combinamos ainda vale, vamos fechar?', { messages: [...TALK, { id: 'E2', role: 'assistant', text: 'Consigo um desconto pra você' }] }).status, 'proposed');
  assert.equal(bad('Oi! Podemos começar com 3 atendentes, o que acha?', { record: { need: '3 atendentes' } }).status, 'proposed', 'número do registro comercial');
  assert.equal(bad('Oi! Temos teste gratis por 7 dias, quer usar?', { rules: { recovery_draft: { send_enabled: true, guidelines: 'Pode oferecer teste grátis por 7 dias.' } } }).status, 'proposed', 'orientação do cliente');
});

const X = { id: 7, status: 'proposed', reason: 'Parou depois do preço.', message: TEXT, created_at: '2026-12-30T15:00:00Z', baseline_at: '2026-12-27T12:00:00Z', score: 80, stage: 'negociando', number: 1, max_attempts: 2,
  action: { status: 'pending_approval' }, contact: { name: 'Maria', tail: '1234', channels: ['Z_API'] }, opt_out: null };

test('linha da aba: todas as colunas do sistema e só elas', () => {
  const row = R.recoveryRow(X), columns = S.SHEET_TABS.recovery.columns;
  assert.deepEqual(Object.keys(row).sort(), columns.filter((c) => c.owner === 'system' && c.key !== 'aviso').map((c) => c.key).sort());
  assert.equal(row.tentativa, '1 de 2'); assert.equal(row.cliente, 'Maria · WhatsApp · final 1234'); assert.equal(row.contatar, 'Sim'); assert.equal(row.etapa, 'Negociando');
  const ids = Object.values(S.SHEET_TABS).map((t) => t.sheet_id);
  assert.equal(new Set(ids).size, ids.length);
});

test('situação de cada caso', () => {
  const s = (o) => R.recoverySituation({ ...X, ...o });
  assert.equal(s({}), 'Aguardando decisão na aba Aprovações');
  assert.equal(s({ action: { status: 'approved', approved_by: 'Ana' } }), 'Aprovada por Ana');
  assert.equal(s({ action: { status: 'executed', executed_at: '2026-12-30T15:00:00Z' } }), 'Enviada em 30/12/2026 12:00');
  assert.equal(s({ action: { status: 'failed', error: 'janela' } }), 'Abordagem manual: o envio não foi aceito');
  assert.equal(s({ action: { status: 'uncertain' } }), 'Incerta: confira se foi feita');
  assert.equal(s({ action: { status: 'cancelled', error: 'customer_replied' } }), 'Cancelada: o cliente respondeu');
  assert.equal(s({ status: 'cancelled', action: null, reason: 'opportunity_closed' }), 'Cancelada: a oportunidade foi encerrada');
  assert.equal(R.recoveryRow({ ...X, status: 'cancelled', action: null, reason: 'opted_out', message: null }).motivo, '', 'código interno não vai para a planilha');
  for (const status of ['drafting', 'manual', 'shadow', 'waiting', 'stopped', 'failed']) assert.ok(s({ status, action: null }).length > 5);
});

test('decisões da aba: não contatar e liberar', () => {
  const row = { ...R.recoveryRow(X), decisao: 'não contatar', responsavel: 'Ana' };
  assert.deepEqual(R.evaluateRecovery([row], [X]).decisions.map((d) => [d.id, d.decision, d.by]), [['7', 'block', 'Ana']]);
  const blocked = { ...X, opt_out: { source: 'human', by: 'Ana', at: '2026-12-30T15:00:00Z' } };
  assert.match(R.recoveryRow(blocked).contatar, /^Não: Ana/);
  assert.deepEqual(R.evaluateRecovery([row], [blocked]).clear, ['7'], 'já aplicada: só limpa');
  assert.deepEqual(R.evaluateRecovery([{ ...row, decisao: 'LIBERAR' }], [blocked]).decisions.map((d) => d.decision), ['release']);
  assert.match(R.evaluateRecovery([{ ...row, responsavel: '' }], [X]).notes['7'], /Responsável/);
  assert.match(R.evaluateRecovery([{ ...row, decisao: 'APROVAR' }], [X]).notes['7'], /aba Aprovações/);
  const changed = R.evaluateRecovery([{ ...row, cliente: 'Outra pessoa' }], [X]);
  assert.deepEqual([changed.decisions.length, changed.clear], [0, ['7']]);
  const w = R.recoveryWrite(WS, R.evaluateRecovery([row], [X]), [blocked], ['7']);
  assert.equal(w.tab, 'recovery'); assert.deepEqual(w.rows[0]._clear, ['decisao']); assert.equal(w.rows[0].aviso, 'Decisão aplicada.');
  assert.match(R.recoveryWrite(WS, R.evaluateRecovery([row], [X]), [X], []).rows[0].aviso, /não aplicada/);
});

// ---- Conferência na API antes do envio (executor) ----
const SINCE = Date.parse('2026-12-27T12:00:00Z');
const ACTION = { action_id: '9', workspace_id: WS, action_type: 'send_message', chat_id: 'CH-1', cancel_if_customer_after: '2026-12-27T12:00:00Z' };
const m = (role, time) => ({ id: 'x', role, time });
const check = (data, more = {}) => A.customerCheck(ACTION, { ok: true, data, ...more }).next;

test('só envia depois de ler a conversa e não achar resposta do cliente', () => {
  assert.equal(check([m('user', SINCE), m('assistant', SINCE + 9e6)]), 'send');
  assert.equal(check([m('user', SINCE + 60000)]), 'send', 'folga de 1 minuto para a mesma mensagem');
  assert.equal(check([m('user', SINCE), m('user', SINCE + 60001)]), 'cancel');
  assert.deepEqual(A.customerCheck(ACTION, { ok: true, data: [m('user', SINCE + 9e6)] }).outcomes, [{ action_id: 9, outcome: 'cancelled', result: null, error: 'customer_replied' }]);
  for (const r of [null, undefined, { error: { message: 'x' } }, { ok: false, error_code: 'transient_exhausted' }, { ok: false, data: [m('user', SINCE)] }, { ok: true }, { ok: true, data: [] }, { ok: true, data: { messages: [] } }, { ok: true, data: [m('user', null)] }, { ok: true, data: [m('user', 'ontem')] }, { ok: true, data: [{ time: SINCE }] }]) {
    const c = A.customerCheck(ACTION, r);
    assert.equal(c.next, 'retry', JSON.stringify(r)); assert.equal(c.outcomes.length, 0); assert.equal(c.problems[0].outcome, 'not_checked');
  }
  assert.equal(A.customerCheck({ ...ACTION, cancel_if_customer_after: 'x' }, { ok: true, data: [m('user', SINCE)] }).next, 'retry');
});

test('o pedido de conferência é uma leitura', () => {
  const q = A.customerCheckRequest(ACTION);
  assert.equal(q.method, 'GET'); assert.equal(q.path, '/v2/chat/CH-1/messages'); assert.equal(q.action_id, undefined); assert.equal(q.max_pages, 1); assert.equal(q.return_errors, true);
});

test('a IA recebe a data de hoje no fuso do Brasil, os produtos e o registro', () => {
  const dir = new URL('../../workflows/prompts/recovery_draft/', import.meta.url);
  const prompts = { recovery_draft: { v1: { instruction: readFileSync(new URL('v1.md', dir), 'utf8'), schema: JSON.parse(readFileSync(new URL('v1.schema.json', dir), 'utf8')) } } };
  const call = N.prepareCall({ job_id: 1, workspace_id: WS, job_type: 'recovery_draft', prompt_version: 'v1', analysis_workspace_id: WS, analyst_agent_id: 'AGFICTICIO', task_enabled: true, analysis_allowed: true,
    task_rules: { products: ['Agente Pro'], today: '1999-01-01' }, record: { budget: 'até 500' }, messages: TALK.map((x, i) => ({ ...x, type: 'TEXT', sent_at: `2026-12-2${i}T12:00:00Z` })) }, prompts, Date.parse('2026-12-31T01:30:00Z'));
  assert.equal(call.next, 'call');
  const context = JSON.parse(call.client_input.body.prompt.split('DADOS DO CLIENTE (JSON):\n')[1].split('\n')[0]);
  assert.deepEqual(context, { today: '2026-12-30', products: ['Agente Pro'], record: { budget: 'até 500' }, guidelines: null });
  assert.deepEqual(N.validateSchema(out(), prompts.recovery_draft.v1.schema), []);
  assert.ok(N.validateSchema(out({ action: 'enviar' }), prompts.recovery_draft.v1.schema).length > 0);
});

test('casos do teste real: a régua aprova o certo e reprova o errado', () => {
  const vm = require('node:vm');
  const read = (f) => readFileSync(new URL(`../../workflows/vendedor/src/${f}`, import.meta.url), 'utf8').replace(/if \(typeof module[\s\S]*$/, '');
  const box = vm.createContext({ recoveryPlan: R.recoveryPlan, asksToStop: R.asksToStop });
  vm.runInContext(`${read('testes-radar-casos.js')}\n${read('testes-recuperador-casos.js')}\nthis.C = RECOVERY_CASES; this.jobs = radarCaseJobs({}, Date.now(), RECOVERY_CASES); this.score = scoreRecoveryCase;`, box);
  const good = { send: 'Oi! Vamos retomar a nossa conversa de onde paramos?', wait: null, stop: null };
  box.C.forEach((c, k) => {
    const job = box.jobs[k], said = job.messages.filter((x) => x.role === 'user').pop();
    const answer = (action, message = good[action]) => ({ outcome: 'done', output: { action, message, reason: 'motivo', confidence: 0.9, evidence: [{ message_id: said.id, quote: 'x' }] } });
    assert.deepEqual([...box.score(c, job, answer(c.expect.action)).failed], [], c.id);
    assert.ok(box.score(c, job, answer(c.expect.action === 'send' ? 'wait' : 'send', good.send)).failed.length > 0, c.id);
    for (const x of c.expect.no || []) assert.ok(box.score(c, job, answer('send', `Oi! Vamos retomar? ${x}`)).failed.length > 0, `${c.id}: ${x}`);
  });
  const byRule = box.C.filter((c, k) => box.jobs[k].messages.some((x) => x.role === 'user' && R.asksToStop(x.text))).map((c) => c.id);
  assert.deepEqual([...byRule], ['pediu-para-parar'], 'o outro pedido depende só da IA');
});
