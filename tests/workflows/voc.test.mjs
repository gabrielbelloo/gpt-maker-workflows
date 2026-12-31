// Testes (mock) da voz do cliente: workflows/estrategico/src/voc.js (D-079). Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const V = require('../../workflows/estrategico/src/voc.js');
const A = require('../../workflows/core/src/analyst.js');
const S = require('../../workflows/core/src/sheets.js');

const item = (o) => ({ kind: 'complaint', category: 'Conexão do WhatsApp', summary: 'O WhatsApp desconecta toda semana', confidence: 0.9, evidence: [{ message_id: 'M1', quote: 'cai toda semana' }], ...o });
const job = (items, messages = { M1: '2026-12-30T15:00:00Z', M2: '2026-12-30T15:01:00Z' }) => ({ output: { items }, messages });
const CAT = (o) => ({ id: 1, name: 'Conexão do WhatsApp', status: 'suggested', merged_name: null, created_at: '2026-12-30T15:00:00Z', decided_by: null, people: 4, complaint: 3, difficulty: 1, need: 0, praise: 0,
  examples: ['O WhatsApp desconecta', 'O QR code não aparece'], ...o });
const line = (c, o) => ({ ...V.vocCategoryRow(c), decisao: '', nome_final: '', responsavel: 'Ana', observacao: '', aviso: '', ...o });

test('cada menção leva assunto, tipo, resumo e a mensagem que comprova', () => {
  assert.deepEqual(V.vocItems(job([item()])), [{ key: 'conexao do whatsapp', category: 'Conexão do WhatsApp', kind: 'complaint', summary: 'O WhatsApp desconecta toda semana', quote: 'cai toda semana',
    message_id: 'M1', said_at: '2026-12-30T15:00:00Z', confidence: 0.9 }]);
  assert.equal(V.vocItems(job([item(), item({ category: 'Preço dos planos', kind: 'need' })])).length, 2, 'uma mensagem com dois assuntos são duas menções');
  assert.equal(V.vocItems(job([item(), item({ kind: 'praise' })])).length, 2, 'mesmo assunto, tipos diferentes');
  assert.equal(V.vocItems(job([item(), item({ evidence: [{ message_id: 'M2', quote: 'caiu' }] })])).length, 2, 'mesmo assunto em duas mensagens: cada uma é rastreável');
  assert.equal(V.vocItems(JSON.parse(JSON.stringify(job([item()]), (k, v) => (k === 'output' || k === 'messages' ? JSON.stringify(v) : v)))).length, 1, 'jsonb como texto');
});

test('o que não vira menção', () => {
  const none = (o, m) => assert.deepEqual(V.vocItems(job([item(o)], m)), [], JSON.stringify(o));
  none({ evidence: [] });
  none({ evidence: [{ message_id: 'M9', quote: 'x' }] });
  none({}, {}); // mensagem já contada antes, da empresa ou de depois do período
  none({ evidence: [{ message_id: 'constructor', quote: 'x' }] });
  none({ confidence: 0.59 });
  none({ kind: 'toString' });
  none({ category: '?!' });
  none({ category: 'a'.repeat(61) });
  none({ summary: '  ' });
  assert.deepEqual(V.vocItems({ output: null, messages: null }), []);
  assert.deepEqual(V.vocItems({ output: 'não é json' }), []);
  assert.equal(V.vocItems(job([item(), item({ category: 'conexao do whatsapp.' })])).length, 1, 'mesmo assunto escrito de outro jeito');
  assert.equal(V.vocItems(job([item({ evidence: [{ message_id: 'M0', quote: 'antiga' }, { message_id: 'M2', quote: 'nova' }] })]))[0].message_id, 'M2', 'vale a primeira ainda não contada');
});

test('nome de assunto e resumo não carregam dado pessoal', () => {
  const [x] = V.vocItems(job([item({ category: 'contato de maria@exemplo.com', summary: 'Pediu retorno no 11 98765-4321' })]));
  assert.ok(!/maria@|98765/.test(JSON.stringify(x)), JSON.stringify(x));
  assert.equal(x.category, 'Contato de [email]');
});

test('decisões da planilha: aprovar, renomear, juntar e recusar', () => {
  const list = [CAT(), CAT({ id: 2, name: 'WhatsApp caindo' }), CAT({ id: 3, name: 'Preço dos planos', status: 'approved', decided_by: 'Ana' })];
  const one = (c, o) => { const e = V.evaluateCategories([line(c, o)], list); return e.decisions[0] || Object.values(e.notes)[0] || (e.clear.length ? 'limpa' : 'nada'); };
  assert.deepEqual(one(list[0], { decisao: 'APROVAR' }), { id: '1', decision: 'approve', by: 'Ana', name: '', key: '', target_id: null });
  assert.deepEqual(one(list[0], { decisao: 'aprovar', nome_final: ' conexão  do canal ' }), { id: '1', decision: 'approve', by: 'Ana', name: 'Conexão do canal', key: 'conexao do canal', target_id: null });
  assert.deepEqual(one(list[1], { decisao: 'JUNTAR', nome_final: 'preco dos planos' }), { id: '2', decision: 'merge', by: 'Ana', name: '', key: '', target_id: '3' });
  assert.equal(one(list[2], { decisao: 'RECUSAR' }).decision, 'reject', 'aprovada também pode ser recusada depois');
  assert.equal(one(list[2], { decisao: 'APROVAR', nome_final: 'Preço' }).name, 'Preço', 'e renomeada');
  assert.match(one(list[1], { decisao: 'JUNTAR' }), /Escreva em "Nome final"/);
  assert.match(one(list[1], { decisao: 'JUNTAR', nome_final: 'Conexão do WhatsApp' }), /Não há outra categoria aprovada/);
  assert.match(one(list[2], { decisao: 'JUNTAR', nome_final: 'Preço dos planos' }), /Não há outra categoria aprovada/, 'nela mesma');
  assert.match(one(list[1], { decisao: 'APROVAR', nome_final: 'Conexao do whatsapp' }), /use JUNTAR/);
  assert.match(one(list[1], { decisao: 'APROVAR', nome_final: 'ab' }), /de 3 a 60/);
  assert.match(one(list[1], { decisao: 'APROVAR', nome_final: 'a'.repeat(61) }), /de 3 a 60/);
  assert.match(one(list[0], { decisao: 'APROVAR', responsavel: '' }), /preencha o Responsável/);
  assert.match(one(list[0], { decisao: 'TALVEZ' }), /use APROVAR, JUNTAR ou RECUSAR/);
  assert.match(one(list[0], { decisao: 'APROVAR', categoria: 'Outra coisa' }), /A linha mudou/);
  assert.equal(one(list[0], {}), 'nada');
});

test('decisão que já valia só sai da planilha', () => {
  const list = [CAT({ status: 'approved', decided_by: 'Ana', name: 'Canal' }), CAT({ id: 2, name: 'WhatsApp caindo', status: 'merged', merged_name: 'Canal', decided_by: 'Ana' }), CAT({ id: 3, name: 'Clima', status: 'rejected', decided_by: 'Ana' })];
  const e = V.evaluateCategories([line(list[0], { decisao: 'APROVAR', nome_final: 'canal' }), line(list[1], { decisao: 'JUNTAR', nome_final: 'CANAL' }), line(list[2], { decisao: 'RECUSAR' })], list);
  assert.deepEqual([e.decisions, e.clear, e.notes], [[], ['1', '2', '3'], {}]);
  const other = [...list, CAT({ id: 4, name: 'Suporte', status: 'approved', decided_by: 'Ana' })];
  assert.equal(V.evaluateCategories([line(other[1], { decisao: 'JUNTAR', nome_final: 'Suporte' })], other).decisions[0].target_id, '4', 'juntada a uma, pode mudar para outra');
});

test('no máximo 80 categorias aprovadas: é o que cabe no pedido à IA', () => {
  const list = [CAT({ id: 999 }), ...Array.from({ length: V.VOC_LIMITS.approved }, (_, k) => CAT({ id: k + 1, name: `Assunto ${k}`, status: 'approved', decided_by: 'Ana' }))];
  assert.match(V.evaluateCategories([line(list[0], { decisao: 'APROVAR' })], list).notes['999'], /Já há 80/);
  assert.equal(V.evaluateCategories([line(list[1], { decisao: 'APROVAR', nome_final: 'Outro nome' })], list).decisions.length, 1, 'renomear uma aprovada continua valendo');
  const two = [CAT({ id: 998, name: 'Outra' }), ...list.slice(0, -1)];
  assert.equal(V.evaluateCategories(two.slice(0, 2).map((c) => line(c, { decisao: 'APROVAR' })), two).decisions.length, 1, 'duas de uma vez com lugar para uma: só a primeira');
  const names = Array.from({ length: 110 }, (_, k) => `${k} ${'x'.repeat(56)}`.slice(0, 60));
  assert.ok(JSON.stringify({ record: { categories: names.slice(0, 80), suggested: names.slice(80) } }).length <= 8000, 'as 110 cabem no limite de contexto');
});

test('gravação das categorias: aplicada sai, não aplicada avisa, e as colunas são as da aba', () => {
  const list = [CAT({ status: 'approved', decided_by: 'Ana' }), CAT({ id: 2, name: 'Clima' })];
  const before = [CAT(), CAT({ id: 2, name: 'Clima' })];
  const e = V.evaluateCategories(before.map((c) => line(c, { decisao: 'APROVAR' })), before);
  const w = V.categoryWrite('WS1', e, list, ['1']);
  assert.deepEqual([w.tab, w.rows[0].aviso, w.rows[0]._clear, w.rows[0].situacao], ['voc_categories', 'Decisão aplicada.', ['decisao'], 'Aprovada, por Ana']);
  assert.match(w.rows[1].aviso, /não aplicada/);
  assert.equal(w.rows[1]._clear, undefined);
  assert.equal(V.vocCategoryRow(CAT({ status: 'merged', merged_name: 'Canal', decided_by: 'Ana' })).situacao, 'Juntada a "Canal", por Ana');
  const system = S.SHEET_TABS.voc_categories.columns.filter((c) => c.owner === 'system').map((c) => c.key).sort();
  assert.deepEqual([...Object.keys(V.vocCategoryRow(CAT())), 'aviso'].sort(), system);
  const ids = Object.values(S.SHEET_TABS).map((t) => t.sheet_id), titles = Object.values(S.SHEET_TABS).map((t) => t.title);
  assert.deepEqual([new Set(ids).size, new Set(titles).size], [ids.length, titles.length], 'nenhuma aba repetida');
});

test('tendência compara proporções, não quantidades', () => {
  assert.equal(V.vocTrend(10, 100, 10, 100), 'Estável');
  assert.equal(V.vocTrend(20, 200, 10, 100), 'Estável', 'o dobro de clientes na semana não é assunto subindo');
  assert.equal(V.vocTrend(15, 100, 10, 100), 'Subindo');
  assert.equal(V.vocTrend(3, 25, 4, 100), 'Estável', 'de 1 para 3 é pouco para chamar de tendência');
  assert.equal(V.vocTrend(4, 25, 4, 100), 'Subindo');
  assert.equal(V.vocTrend(5, 100, 10, 100), 'Caindo');
  assert.equal(V.vocTrend(0, 100, 12, 400), 'Caindo');
  assert.equal(V.vocTrend(0, 100, 8, 400), 'Estável');
  assert.equal(V.vocTrend(3, 50, 0, 100), 'Nova');
  assert.equal(V.vocTrend(2, 50, 0, 100), 'Estável');
  assert.equal(V.vocTrend(9, 10, 1, 19), 'Sem histórico');
});

const WEEK = (n, people) => ({ n, start: `2026-1${n < 3 ? 2 : 1}-0${n + 1}`, end: `2026-12-${10 + n}`, people });
const COUNT = (n, id, o) => ({ n, category_id: id, name: id === null ? 'x' : `C${id}`, status: 'approved', mentions: 1, people: 1, complaint: 1, difficulty: 0, need: 0, praise: 0, problem: 1, ...o });

test('relatório: total da semana, categorias aprovadas, recorrência e o que ficou de fora', () => {
  const w = V.vocWeeks({ workspace_id: 'WS1', weeks: Array.from({ length: 8 }, (_, n) => WEEK(n, n === 3 ? 0 : 10)), all_ids: [1, 2, 3], counts: [
    COUNT(0, null, { people: 6, mentions: 9 }), COUNT(0, 1, { people: 5, complaint: 4 }), COUNT(0, 2, { status: 'suggested', mentions: 2 }), COUNT(0, 3, { status: 'rejected', mentions: 1 }), COUNT(1, 1, {}), COUNT(2, 1, {}), COUNT(5, 1, {})] });
  assert.deepEqual([w.tab, w.rows.length, new Set(w.rows.map((r) => r.linha)).size], ['voc_weeks', 6, 6], '3 semanas com conversa, total e C1 em cada');
  const [total, c1] = w.rows;
  assert.deepEqual([total.categoria, total.clientes, total.percentual, total.analisados, total.fora], ['TODOS OS ASSUNTOS', 6, 60, 10, 3]);
  assert.deepEqual([c1.categoria, c1.clientes, c1.percentual, c1.antes, c1.tendencia, c1.recorrente, c1.reclamacoes], ['C1', 5, 50, 7, 'Subindo', 'Sim, em 3 das últimas 4 semanas', 4]);
  assert.ok(!w.rows.some((r) => /C2|C3/.test(r.categoria)), 'sugerida ou recusada não aparece pelo nome');
  assert.ok(w.delete_keys.includes(`${w.rows[0].semana}|2`) && !w.delete_keys.includes(w.rows[1].linha) && w.delete_keys.some((k) => k.endsWith('|total')), 'tira da planilha o que não é mais aprovado');
  assert.deepEqual(Object.keys(c1).sort(), S.SHEET_TABS.voc_weeks.columns.map((c) => c.key).sort());
  assert.equal(V.vocWeeks({ weeks: [WEEK(0, 0)], counts: [], all_ids: [] }), null);
});

test('assunto que sumiu na semana continua no relatório; sem 20 clientes antes, não há comparação', () => {
  const rows = (people) => V.vocWeeks({ workspace_id: 'WS1', weeks: Array.from({ length: 8 }, (_, n) => WEEK(n, people)), all_ids: [1], counts: [COUNT(2, 1, { people: 4 })] }).rows.filter((r) => r.categoria === 'C1');
  assert.deepEqual(rows(10).map((r) => [r.clientes, r.antes, r.tendencia]), [[0, 10, 'Estável'], [0, 10, 'Estável'], [4, 0, 'Nova']], 'só até a semana em que alguém falou');
  assert.deepEqual(rows(4).map((r) => r.antes), [null, null, null]);
});

test('recorrente pede 3 semanas e 3 clientes com problema', () => {
  const run = (counts) => V.vocWeeks({ workspace_id: 'WS1', weeks: Array.from({ length: 8 }, (_, n) => WEEK(n, 10)), all_ids: [1], counts }).rows[1].recorrente;
  assert.equal(run([COUNT(0, 1), COUNT(1, 1)]), '');
  assert.equal(run([COUNT(0, 1), COUNT(1, 1), COUNT(4, 1)]), '', 'a quinta semana não conta');
  assert.equal(run([COUNT(0, 1, { problem: 5 }), COUNT(1, 1, { problem: 5 })]), '', 'muita gente em só duas semanas');
  assert.equal(run([COUNT(0, 1), COUNT(1, 1), COUNT(2, 1, { problem: 0, praise: 1 })]), '', 'elogio não é problema');
  assert.equal(run([COUNT(0, 1), COUNT(1, 1), COUNT(3, 1)]), 'Sim, em 3 das últimas 4 semanas');
});

test('falas: linha rastreável, sem telefone inteiro, e sai da aba quando passa do período', () => {
  const X = { id: 7, said_at: '2026-12-30T15:00:00Z', kind: 'difficulty', category: 'Conexão do WhatsApp', status: 'approved', summary: 'O QR code não aparece', quote: 'cadê o qr code', agent_name: 'Suporte',
    contact: { name: 'Maria Teste', tail: '1234', channels: ['Z_API'] } };
  const r = V.vocItemRow(X);
  assert.deepEqual(r, { item_id: '7', dito_em: '30/12/2026 12:00', cliente: 'Maria Teste · WhatsApp · final 1234', categoria: 'Conexão do WhatsApp', tipo: 'Dificuldade', resumo: 'O QR code não aparece', trecho: '"cadê o qr code"', agente: 'Suporte' });
  assert.deepEqual(Object.keys(r).sort(), S.SHEET_TABS.voc_items.columns.map((c) => c.key).sort());
  assert.equal(V.vocItemRow({ ...X, status: 'suggested' }).categoria, 'Nova: Conexão do WhatsApp (aguardando decisão)');
  assert.equal(V.vocItemRow({ ...X, status: 'rejected' }).categoria, 'Sem categoria (recusada)');
  const w = V.vocItemsWrite('WS1', [r, { ...r, item_id: '3' }, { item_id: 'anotação', dito_em: 'minha' }], [X]);
  assert.deepEqual([w.delete_keys, w.rows.length], [['3'], 1], 'linha de outra pessoa fica');
});

test('instrução v1: registrada, só a fala do cliente vale e o texto escondido não cria assunto', () => {
  const dir = new URL('../../workflows/prompts/voc/', import.meta.url), prompts = { voc: { v1: { instruction: fs.readFileSync(new URL('v1.md', dir), 'utf8'), schema: JSON.parse(fs.readFileSync(new URL('v1.schema.json', dir), 'utf8')) } } };
  const j = { job_id: 1, workspace_id: 'WS1', job_type: 'voc', prompt_version: 'v1', analysis_workspace_id: 'WS1', analyst_agent_id: 'AN', task_enabled: true, analysis_allowed: true, record: { categories: ['Conexão do WhatsApp'], suggested: ['Preço dos planos'] },
    messages: [{ id: 'M1', role: 'user', type: 'TEXT', text: 'o whats cai toda semana', sent_at: '2026-12-30T15:00:00Z' }, { id: 'M2', role: 'assistant', type: 'TEXT', text: 'cai mesmo, sinto muito', sent_at: '2026-12-30T15:01:00Z' }] };
  const state = A.prepareCall(j, prompts);
  assert.equal(state.next, 'call');
  assert.match(state.client_input.body.prompt, /"categories":\["Conexão do WhatsApp"\],"suggested":\["Preço dos planos"\]/);
  const reply = (items) => A.evaluateCall(state, [{ ok: true, ref: state.context_id, data: { success: true, message: JSON.stringify({ items }) } }], prompts);
  const good = reply([item({ evidence: [{ message_id: 'm1', quote: 'cai toda semana' }] }), item({ evidence: [{ message_id: 'm2', quote: 'sinto muito' }] })]);
  assert.deepEqual([good.outcome, good.output.items.length, good.output.items[0].evidence[0].message_id], ['done', 1, 'M1'], 'fala da empresa não comprova');
  assert.deepEqual(reply([]).output, { items: [] });
  assert.equal(reply([item({ kind: 'outro' })]).next, 'retry_call');
});

test('casos do teste real: a resposta esperada passa pela regra e pela conferência de verdade', () => {
  const src = ['core/src/mask.js', 'core/src/actions.js', 'core/src/sheets.js', 'core/src/approvals.js', 'core/src/decisions.js', 'estrategico/src/voc.js', 'vendedor/src/testes-radar-casos.js', 'estrategico/src/testes-voc-casos.js'];
  const box = vm.createContext({ Intl });
  for (const f of src) vm.runInContext(fs.readFileSync(new URL(`../../workflows/${f}`, import.meta.url), 'utf8'), box);
  vm.runInContext('this.C = VOC_CASES; this.jobs = radarCaseJobs({}, Date.now(), VOC_CASES); this.score = scoreVocCase;', box);
  const { C, jobs, score } = box, first = (k) => jobs[k].messages.find((m) => m.role === 'user').id;
  assert.equal(new Set(C.map((c) => c.id)).size, C.length);
  C.forEach((c, k) => {
    const items = (c.expect.want || []).map((w, n) => item({ kind: w.kind[0], category: w.name || `Assunto ${n} ${w.like}`, evidence: [{ message_id: first(k), quote: 'x' }] }));
    assert.deepEqual([...score(c, jobs[k], { outcome: 'done', output: { items } }).failed], [], c.id);
    const extra = [...items, item({ category: 'Outra coisa', kind: 'praise', evidence: [{ message_id: first(k), quote: 'x' }] })];
    assert.equal(score(c, jobs[k], { outcome: 'done', output: { items: extra } }).failed.length, 1, `${c.id}: menção a mais`);
    if (items.length) assert.ok(score(c, jobs[k], { outcome: 'done', output: { items: [] } }).failed.length >= 1, `${c.id}: menção a menos`);
  });
  assert.match(score(C[0], jobs[0], null).failed[0], /sem resposta válida/);
});

test('os arquivos embutidos funcionam juntos, na ordem do workflow', () => {
  const src = ['core/src/mask.js', 'core/src/actions.js', 'core/src/sheets.js', 'core/src/approvals.js', 'core/src/decisions.js', 'estrategico/src/voc.js'].map((f) => fs.readFileSync(new URL(`../../workflows/${f}`, import.meta.url), 'utf8')).join('\n');
  assert.equal(vm.runInNewContext(`${src}\n;JSON.stringify([vocItems(${JSON.stringify(job([item()]))}).length, vocFailure('report', 'WS1', 'Ler', { error: 'x' }, 0).workflow.name])`, { Intl }), '[1,"GPTM | ESTRATEGICO | VOC | RELATORIO"]');
});
