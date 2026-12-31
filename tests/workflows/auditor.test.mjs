// Testes do auditor de agentes (automação 24, D-082). Dados fictícios.
// Uso: node --test tests/workflows/auditor.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const A = require('../../workflows/treinador/src/auditor.js');
const { SHEET_TABS } = require('../../workflows/core/src/sheets.js');
const { prepareCall, evaluateCall } = require('../../workflows/core/src/analyst.js');
const dir = new URL('../../workflows/prompts/agent_audit/', import.meta.url);
const PROMPTS = { agent_audit: { v1: { instruction: readFileSync(new URL('v1.md', dir), 'utf8'), schema: JSON.parse(readFileSync(new URL('v1.schema.json', dir), 'utf8')) } } };

const AGENT = { workspace_id: 'WS1', agent_id: 'AG1', name: 'Atendente', read_at: '2026-12-28T12:35:00Z' };
const TODAY = '2026-12-31';
const text = (id, t, more) => ({ id, type: 'TEXT', text: t, ...more });
const raw = (o = {}) => ({
  agent: { id: 'AG1', name: 'Atendente', type: 'SUPPORT', communicationType: 'FORMAL', jobName: 'Loja Teste', jobDescription: 'Loja de roupas', behavior: 'Atenda com educação.', ...o.agent },
  settings: { enabledHumanTransfer: true, enabledEmoji: true, enabledReminder: false, maxDailyMessages: null, ...o.settings },
  intentions: o.intentions || [], trainings: o.trainings || [text('T0', 'A loja fica no centro da cidade.')], idle: { actions: [], finishAction: null, ...o.idle },
});
const found = (o) => A.auditRules(raw(o), TODAY);
const names = (o) => found(o).map((f) => f.fingerprint.replace('rule:', ''));
const answers = (r, drop = {}) => Object.entries({ agent: r.agent, settings: r.settings, intentions: r.intentions, trainings: r.trainings, idle: r.idle })
  .map(([k, data]) => ({ workspace_id: 'WS1', ref: `AG1:${k}`, ok: true, status: 200, data, truncated: false, ...drop[k] }));

test('pedidos: só GET, um por bloco, listas paginadas', () => {
  const list = A.auditRequests(AGENT);
  assert.deepEqual(list.map((r) => r.path), ['/v2/agent/AG1', '/v2/agent/AG1/settings', '/v2/agent/AG1/intentions', '/v2/agent/AG1/trainings', '/v2/agent/AG1/idle-actions']);
  assert.ok(list.every((r) => r.method === 'GET' && r.workspace_id === 'WS1' && r.return_errors === true && r.body === undefined));
  assert.deepEqual(list.map((r) => r.paginate === true), [false, false, true, true, false]);
});

test('leitura incompleta é falha, nunca verificação; agente apagado não é falha', () => {
  const ok = A.auditCheck(AGENT, answers(raw()), TODAY);
  assert.equal(ok.failure, undefined);
  assert.deepEqual([ok.payload.source, ok.payload.read_at, ok.payload.findings.length, ok.payload.snapshot.removed], ['rule', AGENT.read_at, 0, false]);
  const failing = [{ trainings: { ok: false, status: 503, error_code: 'transient_exhausted', error: 'HTTP 503' } }, { trainings: { truncated: true } }, { settings: { data: null } }, { intentions: { data: {} } },
    { idle: { ref: 'OUTRO:idle' } }, { agent: { workspace_id: 'WS2' } }, { agent: { data: { id: 'AG2' } } }, { settings: { ok: false, status: 404 } }, { agent: { ok: false, status: 500 } }];
  for (const drop of failing) { const r = A.auditCheck(AGENT, answers(raw(), drop), TODAY); assert.ok(r.failure && !r.payload, JSON.stringify(drop)); }
  assert.ok(A.auditCheck(AGENT, [{ error: 'subworkflow' }], TODAY).failure);
  const gone = A.auditCheck(AGENT, answers(raw(), { agent: { ok: false, status: 404, data: undefined } }), TODAY);
  assert.deepEqual([gone.payload.snapshot, gone.payload.findings], [{ items: [], coverage: {}, removed: true }, []]);
  const twice = A.auditRead(AGENT, answers(raw({ trainings: [text('T1', 'um'), text('T1', 'um'), { type: 'TEXT' }] })));
  assert.equal(twice.raw.trainings.length, 1); // a API repetindo a página não vira treinamento repetido
  const list = [text('T2', 'dois'), text('T1', 'um'), text('T3', 'três')], order = (trainings) => A.auditCheck(AGENT, answers(raw({ trainings })), TODAY).payload.snapshot.items;
  assert.deepEqual(order(list), order([...list].reverse())); // outra ordem não é mudança no agente
});

test('textos do agente: ordem, divisão e o que nunca é guardado', () => {
  const secret = { id: 'I1', type: 'WEBHOOK', active: true, description: 'Consultar pedido', instructions: 'Quando perguntar do pedido', details: 'Informe o prazo', url: 'https://user:senha@api.loja.com/v1?token=SEGREDO1',
    headers: [{ name: 'Authorization', value: 'SEGREDO2' }], params: [{ name: 'key', value: 'SEGREDO3' }], requestBody: '{"k":"SEGREDO4"}', fields: [{ name: 'pedido', description: 'número', required: true }] };
  const r = raw({ agent: { behavior: `${'Regra de atendimento. '.repeat(150)}Fim 😀` }, intentions: [secret, { ...secret, id: 'I2', active: false, description: 'Desligada' }], trainings: [text('T1', 'Um'), { id: 'T2', type: 'WEBSITE', website: 'https://loja.com/?t=SEGREDO5' }, { id: 'T3', type: 'DOCUMENT', documentName: 'manual.pdf' }] });
  const items = A.auditItems(r), all = JSON.stringify([items, A.auditRules(r, TODAY)]);
  assert.ok(!/SEGREDO|senha/.test(all), all);
  assert.ok(!all.includes('Desligada'));
  assert.deepEqual(items.map((i) => i.id), ['training:T1', 'intention:I1', 'settings', 'profile', 'behavior', 'behavior#2']);
  assert.ok(items.every((i) => i.text.length <= A.AUDIT_ITEM_CHARS && i.label));
  assert.match(items[1].text, /^Nome: Consultar pedido\nQuando usar: .*\nDepois de executar: Informe o prazo\nDados que pede: pedido, número, obrigatório$/);
  assert.match(items[2].text, /Transferir para uma pessoa: ligado\nFontes não lidas nesta auditoria: 1 site, 1 documento/);
  assert.deepEqual(A.auditCoverage(r, items), { trainings: 3, intentions: 2, unread: 2, unread_text: '1 site, 1 documento', left_out: 0 });
  assert.ok(A.AUDIT_ITEM_CHARS < 2000, 'o analista corta cada mensagem em 2.000');
  const hard = `${'a'.repeat(1799)}😀${'b'.repeat(2000)}`, chunks = A.auditChunks(hard);
  assert.equal(chunks.join(''), hard);
  assert.ok(chunks.every((c) => c.length <= A.AUDIT_ITEM_CHARS && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(c)));
  assert.deepEqual([A.auditChunks(''), A.auditChunks('x')], [[], ['x']]);
  const huge = raw({ trainings: Array.from({ length: 40 }, (_, k) => text(`T${k}`, 'palavra '.repeat(220))) }), big = A.auditItems(huge), left = A.auditCoverage(huge, big).left_out;
  assert.ok(left > 0 && left < 40);
  const call = prepareCall({ job_id: 1, workspace_id: 'WS1', job_type: 'agent_audit', task_enabled: true, analysis_allowed: true, analysis_workspace_id: 'WS1', analyst_agent_id: 'AN', prompt_version: 'v1',
    messages: big.map((i) => ({ id: i.id, role: 'user', type: i.type, text: i.text, sent_at: null })) }, PROMPTS);
  assert.equal(call.next, 'call');
  assert.ok(call.transcript_dropped <= left, `${call.transcript_dropped} > ${left}`); // o aviso nunca promete mais do que a IA leu
  assert.ok(Object.values(call.id_map).includes('behavior') && !Object.values(call.id_map).includes('training:T0'));
});

test('regras: agente em ordem não gera nada', () => assert.deepEqual(found(), []));

test('regras: perfil e conhecimento', () => {
  assert.deepEqual(names({ agent: { behavior: ' ' } }), ['behavior_empty']);
  assert.deepEqual(names({ agent: { jobDescription: null } }), ['profile_empty']);
  const none = raw({ trainings: [] });
  assert.deepEqual(A.auditRules(none, TODAY).map((f) => f.fingerprint), ['rule:no_knowledge']);
  none.intentions = [{ id: 'I1', type: 'INSTRUCTIONS', instructions: 'Quando pedir', url: '', active: true }];
  assert.deepEqual(A.auditRules(none, TODAY), []);
});

test('regras: transferência desligada', () => {
  const off = (behavior, trainings) => found({ settings: { enabledHumanTransfer: false }, agent: { behavior }, trainings });
  for (const b of ['Se reclamar, transfira para um atendente.', 'Passe para a equipe quando não souber.', 'Encaminhe o caso ao setor financeiro.', 'Chame uma pessoa da loja.']) assert.deepEqual(off(b).map((f) => [f.fingerprint, f.priority]), [['rule:transfer_off', 'high']], b);
  for (const b of ['Nunca transfira para um atendente.', 'Não encaminhe para a equipe.', 'Atenda bem todas as pessoas.', 'A transferência bancária cai em um dia.']) assert.deepEqual(off(b).map((f) => f.fingerprint), ['rule:transfer_none'], b);
  const both = off('Seja educado. Se pedir desconto, passe para a equipe.', [text('T1', 'Trocas: transfira para um atendente.')]);
  assert.deepEqual(both[0].evidence.map((e) => [e.item, e.quote]), [['behavior', 'Se pedir desconto, passe para a equipe.'], ['training:T1', 'Trocas: transfira para um atendente.']]);
  assert.deepEqual(names({ agent: { behavior: 'Transfira para um atendente.' } }), []);
  assert.deepEqual(names({ settings: { enabledHumanTransfer: undefined } }), []); // sem o campo, não afirma nada
});

test('regras: limites e inatividade', () => {
  assert.deepEqual(names({ settings: { maxDailyMessages: 20, maxDailyMessagesLimitAction: 'BLOCK' } }), ['limit_block']);
  assert.deepEqual(names({ settings: { maxDailyMessages: 20, maxDailyMessagesLimitAction: 'TRANSFER' } }), []);
  assert.deepEqual(names({ settings: { maxDailyMessages: null, maxDailyMessagesLimitAction: 'BLOCK' } }), []);
  const idle = (at, finish) => names({ idle: { actions: [{ type: 'SEND_MESSAGE', seconds: at }], finishAction: finish && { seconds: finish } } });
  assert.deepEqual([idle(600, 300), idle(300, 300), idle(120, 300), idle(600, null)], [['idle_late'], ['idle_late'], [], []]);
});

test('regras: treinamentos repetidos e com números diferentes', () => {
  const price = (n) => `O frete para a capital custa ${n} reais.`;
  assert.deepEqual(names({ trainings: [text('B', price(20)), text('A', ` o FRETE para a  capital custa 20 reais. `)] }), ['training_same:A,B']);
  const diff = found({ trainings: [text('B', price('20,50')), text('A', price('1.035,00')), text('C', price('20,50'))] });
  assert.deepEqual(diff.map((f) => [f.fingerprint, f.kind, f.priority]), [['rule:training_same:B,C', 'repetition', 'low'], ['rule:training_numbers:A,C', 'contradiction', 'high']]);
  assert.deepEqual(names({ trainings: [1, 2, 3, 4].map((n) => text(`T${n}`, price(n))) }), []); // lista de variações
  assert.deepEqual(names({ trainings: [text('A', 'Plano básico custa 100 reais.'), text('B', 'Plano completo custa 200 reais.')] }), []);
  assert.deepEqual(names({ trainings: [text('A', 'Loja 1'), text('B', 'Loja 2')] }).filter((n) => n.startsWith('training_numbers')), []);
});

test('regras: informação vencida', () => {
  const at = (t) => names({ trainings: [text('T1', t)] });
  assert.deepEqual(at('Frete grátis até 20/12/2026. Trocas em 7 dias.'), ['expired:training:T1:2026-12-20']);
  assert.deepEqual(at('Promoção de verão, válida de 01/01/2026 até 05/02/26'), ['expired:training:T1:2026-02-05']);
  for (const t of ['Oferta válida de 01/12/2026 até 10/01/2027.', 'Válido até 31/12/2026.', 'A loja abriu em 10/05/2010.', 'Entregamos até 12/2025', 'Promoção até 20/12', 'Válido até 40/40/2020.']) assert.deepEqual(at(t), [], t);
  assert.deepEqual(names({ agent: { behavior: 'Ofereça a promoção até 01/11/2026.' } }), ['expired:behavior:2026-11-01']);
});

test('regras: escrita, vazios e sites parados', () => {
  assert.deepEqual(names({ trainings: [text('T1', 'Quando o cliente perguntar o preço, diga que é 10 reais.'), text('T2', 'Se alguém questionar o prazo, responda 3 dias.')] }), ['training_scripted']);
  assert.deepEqual(names({ trainings: [text('T1', 'Quando chove, a entrega atrasa um dia.')] }), []);
  assert.deepEqual(names({ trainings: [text('T1', ''), text('T2', 'A loja fica no centro da cidade.')] }), ['training_short']);
  const sites = found({ trainings: [{ id: 'T1', type: 'WEBSITE', website: 'https://loja.com/x', trainingInterval: 'NEVER' }, { id: 'T2', type: 'WEBSITE', website: 'https://loja.com', trainingInterval: 'ONE_DAY' }] });
  assert.deepEqual(sites.map((f) => [f.fingerprint, f.evidence.map((e) => e.item)]), [['rule:site_never', ['training:T1']]]);
  assert.deepEqual(names({ trainings: [{ id: 'T1', type: 'DOCUMENT', documentName: 'a.pdf' }] }), []); // sem texto porque a API não entrega
});

test('regras: intenções', () => {
  const it = (o, id = 'I1') => ({ id, type: 'WEBHOOK', active: true, description: 'Consultar pedido', instructions: `Quando perguntar do pedido ${id}`, url: 'https://api.loja.com/pedido', fields: [], ...o });
  const at = (...list) => names({ intentions: list });
  assert.deepEqual(at(it()), []);
  assert.deepEqual([at(it({ url: '' })), at(it({ url: null, type: undefined })), at(it({ url: '', type: 'INSTRUCTIONS' })), at(it({ url: '', active: false }))], [['intention_url:I1'], ['intention_url:I1'], [], []]);
  for (const url of ['http://localhost:5678/x', 'https://abc.ngrok-free.app/x', 'https://a-b.trycloudflare.com/webhook/1', 'https://n8n.loja.com/webhook-test/abc', 'http://192.168.0.10/x', 'https://172.20.1.2:8443/x']) assert.deepEqual(at(it({ url })), ['intention_test:I1'], url);
  assert.deepEqual([at(it({ url: 'http://api.loja.com/x?k=1' })), at(it({ url: 'https://localhostel.com/x' })), at(it({ url: 'https://10.minutos.com/x' })), at(it({ url: 'https://172.40.1.2/x' })), at(it({ url: '@url_base/x' }))], [['intention_http:I1'], [], [], [], []]);
  assert.deepEqual(at(it({ instructions: ' ' })), ['intention_when:I1']);
  const blank = found({ intentions: [it({ fields: [{ name: 'cpf', required: true }, { name: 'obs', required: false }, { name: 'email', description: 'e-mail do cliente', required: true }] })] });
  assert.deepEqual(blank.map((f) => [f.fingerprint, f.evidence[0].quote]), [['rule:intention_fields:I1', 'cpf']]);
  assert.deepEqual(at(it({ instructions: 'Mesma coisa' }, 'I2'), it({ instructions: 'mesma  COISA' })), ['intention_same:I1,I2']);
  assert.deepEqual([A.hostOf('https://u:p@Api.X.com:8080/a?b#c'), A.hostOf('/x'), A.hostOf(null)], ['api.x.com:8080', null, null]);
});

test('regras: telefone e e-mail não saem do agente', () => {
  const f = found({ settings: { enabledHumanTransfer: false }, agent: { behavior: 'Transfira para o atendente no 11 98765-4321 ou ana@loja.com.' }, trainings: [text('T1', 'Fale com ana@loja.com até 01/01/2020.')] });
  assert.equal(f.length, 2);
  assert.ok(!/98765|ana@/.test(JSON.stringify(f)));
});

const ITEMS = [{ id: 'training:T1', type: 'TREINAMENTO', label: 'Treinamento "A"', text: 'Aberto das 9h às 18h.' }, { id: 'settings', type: 'CONFIGURACAO', label: 'Configurações', text: 'Transferir para uma pessoa: desligado' },
  { id: 'behavior', type: 'COMPORTAMENTO', label: 'Comportamento', text: 'Diga que abrimos às 8h.' }, { id: 'behavior#2', type: 'COMPORTAMENTO', label: 'Comportamento', text: 'Informe o prazo de troca. Transfira quem reclamar.' }];
const ev = (...list) => list.map(([message_id, quote]) => ({ message_id, quote }));
const HOURS = { kind: 'contradiction', priority: 'high', confidence: 0.9, finding: 'Horários diferentes.', recommendation: 'Confirme o horário.', evidence: ev(['training:T1', 'das 9h às 18h'], ['behavior', 'abrimos às 8h']) };
const GAP = { kind: 'gap', priority: 'medium', confidence: 0.8, finding: 'Falta o prazo.', recommendation: 'Escreva o prazo.', evidence: ev(['behavior#2', 'Informe o prazo de troca']) };
const job = (findings, o = {}) => ({ workspace_id: 'WS1', job_id: '7', run_id: '9', agent_id: 'AG1', read_at: 'x', fresh: true, output: { findings }, items: ITEMS, coverage: {}, known: [], rules: [], ...o });

test('IA: o que vira recomendação', () => {
  const r = A.auditAi(job([HOURS, GAP]));
  assert.deepEqual([r.source, r.job_id, r.run_id, r.fresh], ['ai', 7, 9, true]);
  assert.deepEqual(r.findings.map((f) => [f.kind, f.priority, f.evidence.map((e) => e.item).join('+')]), [['contradiction', 'high', 'training:T1+behavior'], ['gap', 'medium', 'behavior']]);
  assert.equal(r.findings[0].evidence[0].label, 'Treinamento "A"');
  const none = [{ ...HOURS, confidence: 0.59 }, { ...HOURS, evidence: HOURS.evidence.slice(0, 1) }, { ...HOURS, evidence: [HOURS.evidence[0], HOURS.evidence[0]] }, { ...HOURS, kind: 'config' }, { ...GAP, evidence: ev(['training:OUTRO', 'x']) }, { ...GAP, finding: ' ' }];
  assert.deepEqual(A.auditAi(job(none)).findings, []);
  assert.equal(A.auditAi(job([HOURS, { ...HOURS, finding: 'De novo.' }])).findings.length, 1);
  assert.equal(A.auditAi(job(Array.from({ length: 20 }, (_, k) => ({ ...GAP, evidence: ev(['behavior', `trecho ${k}x`]) })))).findings.length, 12);
  const masked = A.auditAi(job([{ ...GAP, finding: 'Ligue 11 98765-4321', recommendation: 'Fale com ana@loja.com', evidence: ev(['behavior', 'tel 11 98765-4321']) }])).findings[0];
  assert.ok(!/98765|ana@/.test(JSON.stringify(masked)));
  assert.equal(A.auditAi(job([HOURS], { output: null })).fresh, false);
  assert.equal(A.auditAi(job([HOURS], { fresh: false })).fresh, false);
  assert.equal(A.auditAi(job(JSON.stringify([HOURS]), { output: JSON.stringify({ findings: [HOURS] }), items: JSON.stringify(ITEMS) })).findings.length, 1);
});

test('IA: fontes não lidas e transferência já apontada', () => {
  const hidden = A.auditAi(job([GAP, HOURS], { coverage: { unread: 2, unread_text: '1 site, 1 documento' } })).findings;
  assert.deepEqual(hidden.map((f) => f.priority), ['low', 'high']);
  assert.match(hidden[0].recommendation, /^Escreva o prazo\. Antes, confira se a informação está em: 1 site, 1 documento\./);
  assert.ok(!hidden[1].recommendation.includes('Antes'));
  const off = { ...HOURS, kind: 'conflict', evidence: ev(['settings', 'Transferir para uma pessoa: desligado'], ['behavior#2', 'Transfira quem reclamar']) };
  assert.equal(A.auditAi(job([off])).findings.length, 1);
  assert.equal(A.auditAi(job([off], { rules: ['rule:transfer_off'] })).findings.length, 0);
});

test('IA: o mesmo achado com outras palavras cai na mesma linha', () => {
  const first = A.auditAi(job([HOURS])).findings[0], known = [{ fingerprint: first.fingerprint, evidence: first.evidence }];
  const again = { ...HOURS, kind: 'conflict', finding: 'Outro texto.', evidence: ev(['behavior', 'Diga que abrimos às 8h'], ['training:T1', 'Aberto das 9h às 18h.']) };
  assert.equal(A.auditAi(job([again], { known })).findings[0].fingerprint, first.fingerprint);
  for (const other of [ev(['training:T1', 'Aberto'], ['behavior#2', 'prazo de troca']), ev(['training:T1', 'das 9h às 18h'], ['settings', 'desligado'])]) assert.notEqual(A.auditAi(job([{ ...HOURS, evidence: other }], { known })).findings[0].fingerprint, first.fingerprint);
  const two = A.auditAi(job([again, { ...HOURS, evidence: ev(['behavior', 'às 8h'], ['training:T1', 'às 18h']) }], { known })).findings.map((f) => f.fingerprint);
  assert.equal(new Set(two).size, 2); // o achado antigo só casa uma vez, e o segundo não se perde
  assert.equal(two[0], first.fingerprint);
  assert.ok(two.every((f) => f.length <= 300));
});

test('IA: passa pelo analista com o prompt e o schema reais', () => {
  const state = prepareCall({ job_id: 1, workspace_id: 'WS1', job_type: 'agent_audit', task_enabled: true, analysis_allowed: true, analysis_workspace_id: 'WS1', analyst_agent_id: 'AN', prompt_version: 'v1',
    messages: ITEMS.map((i) => ({ id: i.id, role: 'user', type: i.type, text: i.text, sent_at: null })) }, PROMPTS);
  assert.equal(state.next, 'call');
  assert.deepEqual(Object.values(state.id_map), ITEMS.map((i) => i.id)); // sem data, vale a ordem gravada
  assert.match(state.client_input.body.prompt, /"id":"m1","role":"user","text":"Aberto das 9h às 18h\.","type":"TREINAMENTO"/);
  assert.ok(state.client_input.body.prompt.length <= 4000 && !state.client_parts.length);
  const reply = JSON.stringify({ findings: [{ ...HOURS, evidence: ev(['m1', 'das 9h às 18h'], ['m3', 'abrimos às 8h']) }, { ...GAP, evidence: ev(['m4', 'trecho inventado']) }] });
  const r = evaluateCall(state, [{ ok: true, ref: state.context_id, data: { success: true, message: reply } }], PROMPTS);
  const run = (r.runs || []).slice(-1)[0];
  assert.equal(run.valid, true);
  assert.equal(run.dropped_items, 1);
  assert.deepEqual(A.auditAi(job([], { output: run.output })).findings.map((f) => f.evidence.map((e) => e.item)), [['training:T1', 'behavior']]);
});

const REC = { id: 5, agent_name: 'Atendente', source: 'rule', kind: 'config', priority: 'high', finding: 'Sem endereço.', recommendation: 'Preencha.', evidence: [{ item: 'x', label: 'Intenção "A"', quote: 'A' }],
  status: 'open', decided_by: null, reopened_at: null, closed_at: null, first_seen_at: '2026-12-28T12:35:00Z', checked_at: '2026-12-31T12:35:00Z' };

test('planilha: linha e situação', () => {
  const row = A.auditRow(REC), keys = SHEET_TABS.audit.columns.filter((c) => c.owner === 'system' && c.key !== 'aviso').map((c) => c.key);
  assert.deepEqual(Object.keys(row).sort(), [...keys].sort());
  assert.deepEqual([row.encontrada_em, row.prioridade, row.tipo, row.trechos, row.origem, row.situacao], ['28/12/2026 09:35', 'Alta', 'Problema de configuração', 'Intenção "A": "A"', 'Regra fixa', 'Aberta']);
  const at = (o) => A.auditRow({ ...REC, ...o }).situacao;
  assert.deepEqual([at({ reopened_at: 'x' }), at({ status: 'applied', decided_by: 'Ana' }), at({ status: 'dismissed', decided_by: 'Ana' }), at({ status: 'gone', closed_at: '2026-12-31T12:00:00Z' }), at({ status: 'gone', decided_by: 'Ana', closed_at: '2026-12-31T12:00:00Z' })],
    ['Voltou a aparecer', 'Aplicada, por Ana', 'Descartada, por Ana', 'Não aparece mais desde 31/12/2026', 'Resolvida: não aparece mais desde 31/12/2026']);
  const agent = { agent_id: 'AG1', name: 'Atendente', active: true, removed: false, checked_at: REC.checked_at, changed_at: REC.first_seen_at, coverage: { trainings: 3, intentions: 1, unread_text: '1 site', left_out: 2 }, ai: 'done', ai_at: REC.checked_at, open: 2, high: 1 };
  const line = A.auditAgentRow(agent);
  assert.deepEqual(Object.keys(line).sort(), SHEET_TABS.audit_agents.columns.map((c) => c.key).sort());
  assert.deepEqual([line.situacao, line.analise, line.abertas, line.altas], ['Ativo', 'Feita em 31/12/2026 09:35', 2, 1]);
  assert.match(line.fora, /^1 site: a API não entrega o conteúdo\. 2 textos de treinamento ficaram fora/);
  assert.deepEqual([A.auditAgentRow({ ...agent, active: false, ai: 'failed' }), A.auditAgentRow({ ...agent, removed: true, coverage: {} }), A.auditAgentRow({ ...agent, ai: null })].map((l) => [l.situacao, l.analise]),
    [['Inativo', 'Falhou: tenta de novo na próxima verificação'], ['Não existe mais no GPT Maker', ''], ['Ativo', 'Ainda não feita']]);
});

test('planilha: decisões de uma pessoa', () => {
  const line = (o, rec = REC) => ({ ...A.auditRow(rec), aviso: '', status: '', responsavel: '', observacao: '', ...o });
  const at = (o, rec) => A.evaluateAudit([line(o, rec)], [rec || REC]);
  assert.deepEqual(at({ status: 'aplicada', responsavel: 'Ana' }).decisions.map((d) => [d.id, d.decision, d.by]), [['5', 'applied', 'Ana']]);
  assert.deepEqual(at({ status: 'Descartada' }).decisions, []);
  assert.match(at({ status: 'TALVEZ', responsavel: 'Ana' }).notes['5'], /^Status desconhecido/);
  const applied = { ...REC, status: 'applied', decided_by: 'Ana' };
  assert.deepEqual([at({ status: 'APLICADA', responsavel: 'Ana' }, applied).decisions, at({ status: 'ABERTA', responsavel: 'Ana' }, applied).decisions[0].decision], [[], 'open']);
  // Voltou a aparecer: a marcação antiga continua na célula e não pode valer de novo.
  const stale = A.evaluateAudit([line({ status: 'APLICADA', responsavel: 'Ana' }, applied)], [{ ...REC, reopened_at: 'x', decided_by: 'Ana' }]);
  assert.deepEqual([stale.decisions, stale.clear], [[], ['5']]);
  assert.match(stale.notes['5'], /voltou a aparecer/);
  const gone = A.evaluateAudit([line({ status: 'APLICADA', responsavel: 'Ana' }, applied)], [{ ...applied, status: 'gone', closed_at: REC.checked_at }]);
  assert.deepEqual([gone.decisions, gone.clear, gone.notes], [[], ['5'], {}]);
  const e = at({ status: 'APLICADA', responsavel: 'Ana' });
  assert.match(A.auditWrite('WS1', e, [REC], []).rows[0].aviso, /^Status não aplicado/);
  assert.equal(A.auditWrite('WS1', e, [REC], ['5']).rows[0].aviso, '');
  assert.deepEqual(A.auditWrite('WS1', at({}), [], []).delete_keys, ['5']);
});

test('falha registrada sem dado pessoal e uma por hora', () => {
  const f = A.auditFailure('WS1', 'Ler agente AG1', { error: 'HTTP 500 ana@loja.com' }, Date.parse('2026-12-31T12:35:00Z'));
  assert.equal(f.execution.id, 'auditor:WS1:Ler agente AG1:2026-12-31T12');
  assert.ok(!f.execution.error.message.includes('ana@'));
  assert.equal(A.auditToday(Date.parse('2027-01-01T01:00:00Z')), '2026-12-31');
});

test('agentes fictícios do teste real: a correção separa resposta certa de errada', () => {
  const ctx = vm.createContext({ module: undefined });
  const files = ['core/src/mask.js', 'core/src/actions.js', 'core/src/sheets.js', 'core/src/approvals.js', 'core/src/decisions.js', 'treinador/src/auditor.js', 'treinador/src/testes-auditor-casos.js'];
  vm.runInContext(files.map((f) => readFileSync(new URL(`../../workflows/${f}`, import.meta.url), 'utf8')).join('\n') + '\nglobalThis.T = { AUDIT_CASES, auditCaseJobs, scoreAuditCase };', ctx);
  const { AUDIT_CASES, auditCaseJobs, scoreAuditCase } = ctx.T;
  const jobs = JSON.parse(JSON.stringify(auditCaseJobs({ workspace_id: 'WS1', analysis_workspace_id: 'WS1', analyst_agent_id: 'AN', prompt_version: 'v1' })));
  assert.equal(new Set(AUDIT_CASES.map((c) => c.id)).size, AUDIT_CASES.length);
  let parts = 0;
  AUDIT_CASES.forEach((c, k) => {
    const state = prepareCall(jobs[k], PROMPTS);
    assert.equal(state.next, 'call', c.id);
    assert.equal(state.transcript_dropped || 0, 0, c.id);
    parts += state.client_parts.length;
    const f = c.expect.find, item = (i) => jobs[k].items.find((x) => x.id === (/^T\d+$/.test(i) ? `training:${i}` : i)), ids = f ? (f.items.length > 1 ? f.items : [f.items[0], f.items[0]]) : [];
    const finding = (o) => ({ kind: f.kinds[0], priority: 'high', confidence: 0.9, finding: 'Achado.', recommendation: 'Corrija.', evidence: ids.map((i, n) => ({ message_id: item(i).id, quote: item(i).text.slice(n * 5, n * 5 + 12) })), ...o });
    const at = (findings) => scoreAuditCase(c, jobs[k], { outcome: 'done', output: { findings } }).failed;
    assert.deepEqual([...at(f ? [finding()] : [])], [], c.id);
    if (f) assert.equal(at([]).length, 1, c.id);
    else assert.equal(at([{ kind: 'gap', priority: 'low', confidence: 0.9, finding: 'x', recommendation: 'y', evidence: [{ message_id: 'behavior', quote: 'x' }] }]).length, 1, c.id);
    if (c.expect.never) assert.equal(at([finding({ finding: 'Fale com a Joana.' })]).length, 1);
    assert.equal(scoreAuditCase(c, jobs[k], { outcome: 'failed', error: 'x' }).failed.length, 1);
  });
  assert.equal(parts, 1, 'chamadas de add-message do teste real');
});
