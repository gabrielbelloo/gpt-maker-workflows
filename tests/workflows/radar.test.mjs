// Testes (mock) do radar de intenção de compra: workflows/vendedor/src/radar.js (D-073). Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../../workflows/vendedor/src/radar.js');
const S = require('../../workflows/core/src/sheets.js');

const NOW = Date.UTC(2026, 11, 30, 18, 0);
const ev = (quote, id = 'M1') => [{ message_id: id, quote }];
const sig = (kind, value, quote = value, id) => ({ kind, value, confidence: 0.9, evidence: ev(quote, id) });
const RULES = { hot_score: 70, products: ['Agente Essencial', { name: 'Integração sob medida', description: 'projeto' }] };
const answer = (o) => ({ score: 80, stage: 'pronto', confidence: 0.9, evidence: ev('quero fechar'), signals: [], ...o });
const OPP = {
  opportunity_id: 7, status: 'open', score: 85, stage: 'negociando', opened_at: '2026-12-30T17:00:00Z', analyzed_at: '2026-12-30T17:55:00Z',
  last_customer_message_at: '2026-12-30T17:40:00Z', alerted_stages: [], closed_by: null, contact: { name: 'Maria Teste', tail: '1234', channels: ['Z_API'] },
  signals: [{ kind: 'product', value: 'Agente Essencial', in_catalog: true, evidence_quote: 'o essencial' }, { kind: 'product', value: 'chatbot', in_catalog: false, evidence_quote: 'chatbot' },
    { kind: 'objection', value: 'achou caro', evidence_quote: 'ficou caro' }, { kind: 'objection', value: 'fala com a sócia', evidence_quote: 'vou ver com minha sócia' }, { kind: 'deadline', value: 'até sexta', evidence_quote: 'preciso até sexta' }],
};
const tenant = (o = {}, rules = RULES) => ({ workspace_id: 'WS1', rules, opportunities: [{ ...OPP, ...o }] });

test('regras: nota de corte e produtos do cliente; configuração ausente ou inválida usa o padrão 70 e nenhuma lista', () => {
  assert.deepEqual(R.radarRules(RULES), { hot_score: 70, products: ['Agente Essencial', 'Integração sob medida'] });
  assert.deepEqual(R.radarRules(JSON.stringify({ hot_score: 85 })), { hot_score: 85, products: [] });
  for (const bad of [null, undefined, 'x', { hot_score: '90' }, { hot_score: 0 }, { hot_score: 101 }, { products: 'a' }]) assert.deepEqual(R.radarRules(bad), { hot_score: 70, products: [] });
});

test('produto: nome da lista sem ligar para acento e maiúscula; o que não está na lista fica marcado', () => {
  const r = R.radarResult(answer({ signals: [sig('product', 'agente  essencial'), sig('product', 'integracao sob medida'), sig('product', 'chatbot')] }), RULES);
  assert.deepEqual(r.signals.map((s) => [s.value, s.in_catalog]), [['Agente Essencial', true], ['Integração sob medida', true], ['chatbot', false]]);
  assert.equal(R.radarResult(answer({ signals: [sig('budget', '500')] }), RULES).signals[0].in_catalog, null);
});

test('nota exatamente no corte é quente; um ponto abaixo não', () => {
  assert.equal(R.radarResult(answer({ score: 70 }), RULES).hot, true);
  assert.equal(R.radarResult(answer({ score: 69 }), RULES).hot, false);
  assert.equal(R.radarResult(answer({ score: 80 }), { hot_score: 81 }).hot, false);
});

test('sem evidência não há oportunidade, por maior que seja a nota', () => {
  const r = R.radarResult(answer({ score: 99, evidence: [], signals: [] }), RULES);
  assert.deepEqual([r.score, r.stage, r.hot, r.signals], [0, null, false, []]);
});

test('sem interesse: nota zero e nenhum sinal, mesmo que a resposta traga outra coisa', () => {
  const r = R.radarResult(answer({ score: 90, stage: null, signals: [sig('product', 'Agente Essencial')] }), RULES);
  assert.deepEqual([r.score, r.stage, r.hot, r.signals], [0, null, false, []]);
});

test('sinal repetido vale uma vez, dado pessoal é mascarado e resposta expurgada não tem resultado', () => {
  const r = R.radarResult(answer({ signals: [sig('objection', 'Caro'), sig('objection', 'caro'), sig('closing', 'liga no +55 11 98765-4321')] }), RULES);
  assert.deepEqual(r.signals.map((s) => s.value), ['Caro', 'liga no [telefone]']);
  assert.equal(R.radarResult(null, RULES), null);
  assert.equal(R.radarResult('lixo', RULES), null);
});

test('linha da planilha: tudo que é nosso preenchido, nada de coluna de pessoa, só o final do telefone', () => {
  const row = R.radarRow(OPP);
  const columns = S.SHEET_TABS.opportunities.columns;
  assert.deepEqual(Object.keys(row).sort(), columns.filter((c) => c.owner === 'system' && c.key !== 'aviso').map((c) => c.key).sort());
  assert.equal(row.cliente, 'Maria Teste · WhatsApp · final 1234');
  assert.equal(row.produtos, 'Agente Essencial; chatbot (fora da lista)');
  assert.equal(row.objecoes, 'achou caro; fala com a sócia');
  assert.equal(row.trecho, 'preciso até sexta');
  assert.equal(row.aberta_em, '30/12/2026 14:00');
  assert.equal(R.radarRow({ ...OPP, stage: null, score: 0, signals: [] }).etapa, 'Sem interesse agora');
  assert.equal(R.radarRow({ ...OPP, status: 'lost', closed_by: 'Ana' }).situacao, 'Perdida, por Ana');
});

test('abas da planilha com identificadores diferentes', () => {
  const ids = Object.values(S.SHEET_TABS).map((t) => t.sheet_id);
  assert.equal(new Set(ids).size, ids.length);
});

test('alerta: uma vez por oportunidade e etapa, com chave própria', () => {
  const [a] = R.radarAlerts(tenant(), NOW);
  assert.equal(a.dedup_key, '7:negociando');
  assert.equal(a.source, 'a1:oportunidade');
  assert.match(a.text, /Maria Teste · WhatsApp · final 1234\nNota 85 de 100 · Negociando\nProduto: Agente Essencial; chatbot \(fora da lista\)\nPrazo: até sexta\nObjeção: achou caro; fala com a sócia\n"preciso até sexta"$/);
  assert.deepEqual(R.radarAlerts(tenant({ alerted_stages: ['negociando'] }), NOW), []);
  assert.equal(R.radarAlerts(tenant({ alerted_stages: ['negociando'], stage: 'pronto' }), NOW).length, 1);
});

test('sem alerta: esfriou, sem interesse, fechada ou análise antiga', () => {
  assert.equal(R.radarAlerts(tenant({ score: 70 }), NOW).length, 1);
  for (const o of [{ score: 69 }, { stage: null, score: 0 }, { status: 'won', closed_by: 'Ana' }, { analyzed_at: '2026-12-30T15:59:00Z' }]) assert.deepEqual(R.radarAlerts(tenant(o), NOW), [], JSON.stringify(o));
  assert.deepEqual(R.radarAlerts(tenant({}, { hot_score: 90 }), NOW), []);
});

const sheetLine = (o, extra) => ({ ...R.radarRow(o), resultado: '', responsavel: '', observacao: '', aviso: '', ...extra });

test('resultado marcado por uma pessoa: ganha, perdida e reabrir', () => {
  const read = (o, extra) => R.evaluateRadar([sheetLine(o, extra)], [o]);
  assert.deepEqual(read(OPP, { resultado: 'ganha', responsavel: 'Ana' }).decisions, [{ id: '7', decision: 'won', by: 'Ana', note: '' }]);
  assert.equal(read(OPP, { resultado: 'PERDIDA', responsavel: 'Ana' }).decisions[0].decision, 'lost');
  assert.equal(read({ ...OPP, status: 'won', closed_by: 'Ana' }, { resultado: 'ABERTA', responsavel: 'Ana' }).decisions[0].decision, 'open');
  assert.deepEqual(read({ ...OPP, status: 'won', closed_by: 'Ana' }, { resultado: 'GANHA', responsavel: 'Ana' }).decisions, []); // já aplicada
});

test('resultado recusado: sem responsável, texto desconhecido, cliente trocado na linha', () => {
  const read = (extra) => R.evaluateRadar([sheetLine(OPP, extra)], [OPP]);
  assert.match(read({ resultado: 'GANHA' }).notes[7], /Responsável/);
  assert.match(read({ resultado: 'GANHA', responsavel: 'ai' }).notes[7], /Responsável/);
  assert.match(read({ resultado: 'TALVEZ', responsavel: 'Ana' }).notes[7], /desconhecido/);
  const changed = read({ resultado: 'GANHA', responsavel: 'Ana', cliente: 'Outra' });
  assert.deepEqual([changed.decisions, changed.clear], [[], ['7']]);
});

test('a nota mudar entre a leitura e a decisão não derruba o resultado', () => {
  assert.equal(R.evaluateRadar([sheetLine(OPP, { resultado: 'GANHA', responsavel: 'Ana', nota: 71, etapa: 'Avaliando' })], [OPP]).decisions.length, 1);
});

test('gravação: aviso quando não deu para reabrir; linha que saiu da consulta sai da planilha', () => {
  const closed = { ...OPP, status: 'lost', closed_by: 'Ana' }, gone = { ...OPP, opportunity_id: 8 };
  const e = R.evaluateRadar([sheetLine(closed, { resultado: 'ABERTA', responsavel: 'Ana' }), sheetLine(gone)], [closed, gone]);
  const w = R.radarWrite('WS1', e, [closed], []);
  assert.match(w.rows[0].aviso, /já tem outra oportunidade aberta/);
  assert.deepEqual([w.tab, w.delete_keys], ['opportunities', ['8']]);
  assert.equal(R.radarWrite('WS1', e, [OPP], ['7']).rows[0].aviso, '');
});

test('falha registrada uma vez por hora e sem dados pessoais', () => {
  const f = R.radarFailure('WS1', 'Gravar oportunidades', { error: { description: 'erro com +5511987654321' } }, Date.UTC(2026, 11, 30, 18, 5));
  assert.equal(f.execution.id, 'radar:WS1:Gravar oportunidades:2026-12-30T18');
  assert.equal(f.execution.error.message, 'RADAR - ws=WS1: Gravar oportunidades: erro com [telefone]');
});

const K = require('../../workflows/vendedor/src/testes-radar-casos.js');
const A = require('../../workflows/core/src/analyst.js');

test('casos do analista real: conversas válidas, ids únicos e datas em ordem', () => {
  const jobs = K.radarCaseJobs({ workspace_id: 'WS1', prompt_version: 'v2', analysis_workspace_id: 'WS1', analyst_agent_id: 'AG1' }, NOW);
  assert.equal(new Set(K.RADAR_CASES.map((c) => c.id)).size, jobs.length);
  const schema = require('../../workflows/prompts/intent/v2.schema.json');
  for (const job of jobs) {
    const s = A.prepareCall(job, { intent: { v2: { instruction: 'x', schema } } }, NOW);
    assert.equal(s.next, 'call', s.error);
    assert.deepEqual(Object.values(s.id_map), job.messages.map((m) => m.id)); // a ordem das datas é a da conversa
  }
  const old = jobs.find((j) => j.messages[0].id.startsWith('interesse-antigo')).messages.map((m) => m.sent_at.slice(0, 10));
  assert.deepEqual([old[0], old.at(-1)], ['2026-10-01', '2026-12-30']);
});

test('a correção dos casos aponta o que saiu errado', () => {
  const c = K.RADAR_CASES.find((x) => x.id === 'pronto');
  const good = answer({ score: 95, signals: [sig('product', 'Agente Profissional'), sig('budget', 'até 800'), sig('deadline', 'sexta'), sig('urgency', 'equipe saiu'), sig('closing', 'como pagar')] });
  assert.deepEqual(K.scoreRadarCase(c, { outcome: 'done', output: good }, R.radarResult).failed, []);
  const bad = K.scoreRadarCase(c, { outcome: 'done', output: answer({ score: 50, stage: 'avaliando', signals: [sig('budget', '697')] }) }, R.radarResult);
  assert.equal(bad.failed.length, 7);
  assert.equal(K.scoreRadarCase(c, { outcome: 'failed', error: 'x' }, R.radarResult).failed.length, 1);
});
