// Testes (mock) da origem e conversão dos contatos: workflows/estrategico/src/origins.js (D-081). Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const O = require('../../workflows/estrategico/src/origins.js');
const S = require('../../workflows/core/src/sheets.js');

const zero = { people: 1, returned: 0, human: 0, interested: 0, likely: 0, won: 0, lost: 0, open: 0 };
const g = (o) => ({ n: 0, kind: 'none', title: null, ref_id: null, url: null, chat_type: 'Z_API', agent_id: 'AG1', ...zero, ...o });
const R = (groups, o) => ({ workspace_id: 'WS1', has_results: true, months: ['2026-12', '2026-11', '2026-10', '2026-09'], groups, agents: [{ id: 'AG1', name: 'Vendas' }, { id: 'AG2', name: 'Suporte' }], ...o });
const pick = (rows, cut, name, month = '2026-12') => rows.find((r) => r.mes === month && r.recorte === cut && r.nome === name);

test('uma linha por mês e recorte, somando os grupos', () => {
  const rows = O.originRows(R([g({ people: 6, kind: 'ad', title: 'Oferta', ref_id: '77', returned: 2, human: 1, interested: 3, likely: 1, won: 1, lost: 1, open: 1 }),
    g({ people: 3, chat_type: 'WIDGET', agent_id: 'AG2' }), g({ people: 1, kind: 'unknown' }), g({ n: 2, people: 4 })]));
  assert.deepEqual(rows.map((r) => [r.linha, r.contatos, r.percentual]), [['2026-12|total|', 10, 100], ['2026-12|origem|ad', 6, 60], ['2026-12|origem|none', 3, 30], ['2026-12|origem|unknown', 1, 10],
    ['2026-12|anuncio|ad:77', 6, 60], ['2026-12|canal|Z_API', 7, 70], ['2026-12|canal|WIDGET', 3, 30], ['2026-12|agente|AG1', 7, 70], ['2026-12|agente|AG2', 3, 30],
    ['2026-10|total|', 4, 100], ['2026-10|origem|none', 4, 100], ['2026-10|canal|Z_API', 4, 100], ['2026-10|agente|AG1', 4, 100]], 'maiores primeiro; mês sem contato não tem linha');
  assert.deepEqual(pick(rows, 'Origem', 'Anúncio'), { linha: '2026-12|origem|ad', mes: '2026-12', situacao: 'Em andamento', recorte: 'Origem', nome: 'Anúncio', detalhe: '', contatos: 6, percentual: 60, voltaram: 2, pessoa: 1,
    interesse: 3, provaveis: 1, ganhos: 1, perdidos: 1, abertos: 1, conversao: null });
  assert.equal(pick(rows, 'Total', 'TODOS OS CONTATOS', '2026-10').situacao, 'Encerrado');
  assert.deepEqual(O.originRows(R([])), []);
  assert.equal(O.originRows(JSON.parse(JSON.stringify(R([g()]), (k, v) => (['months', 'groups', 'agents'].includes(k) ? JSON.stringify(v) : v)))).length, 4, 'jsonb como texto');
});

test('nome de cada linha', () => {
  const rows = O.originRows(R([g({ kind: 'referral', title: ' Indicação  A ' }), g({ kind: 'unknown', chat_type: null, agent_id: null }), g({ chat_type: 'CANAL_NOVO', agent_id: 'AG9' })]));
  assert.deepEqual(rows.filter((r) => r.recorte !== 'Total').map((r) => r.nome).sort(), ['Agente não identificado', 'Agente não identificado', 'CANAL_NOVO', 'Desconhecida', 'Indicação A', 'Não informado', 'Outra indicação de origem', 'Sem anúncio', 'Vendas', 'WhatsApp'].sort());
});

test('anúncio: ID, depois título, depois endereço, sem dado pessoal', () => {
  const ad = (o) => O.originAd(g({ kind: 'ad', ...o }));
  assert.deepEqual(ad({ ref_id: '120000000000000001', title: 'Oferta', url: 'https://x.test/a' }), { key: 'ad:120000000000000001', name: 'Oferta', detail: '120000000000000001' });
  assert.deepEqual(ad({ ref_id: '77' }), { key: 'ad:77', name: 'Anúncio 77', detail: '77' });
  assert.deepEqual(ad({ title: 'Oferta', url: 'https://x.test/a' }), { key: 'ad:oferta', name: 'Oferta', detail: 'x.test/a' });
  assert.deepEqual(ad({ url: 'https://x.test/a' }), { key: 'ad:x.test/a', name: 'x.test/a', detail: '' });
  assert.deepEqual(ad({}), { key: 'ad:-', name: 'Sem detalhe', detail: '' });
  assert.equal(ad({ ref_id: '=IMPORTXML("x")' }).key, 'ad:-', 'ID fora do formato não é usado');
  assert.ok(!/98765|maria@/.test(JSON.stringify([ad({ title: 'Fale com maria@exemplo.com' }), ad({ url: 'https://wa.me/5511987654321' })])));
  const two = O.originRows(R([g({ kind: 'ad', ref_id: '77', title: 'Oferta nova', people: 2 }), g({ kind: 'ad', ref_id: '77', title: 'Oferta antiga', chat_type: 'WIDGET' })])).filter((r) => r.recorte === 'Anúncio ou indicação');
  assert.deepEqual(two.map((r) => [r.nome, r.contatos]), [['Oferta nova', 3]], 'mesmo ID é o mesmo anúncio');
});

test('resultado: vazio sem o radar, e % de ganhos só com 20 contatos', () => {
  const win = (people, o) => O.originRows(R([g({ people, won: 5, interested: 8 })], o))[0];
  assert.equal(win(19).conversao, null);
  assert.equal(win(20).conversao, 25);
  assert.equal(win(19).ganhos, 5);
  const off = win(20, { has_results: false });
  assert.deepEqual([off.interesse, off.provaveis, off.ganhos, off.perdidos, off.abertos, off.conversao, off.contatos], [null, null, null, null, null, null, 20], 'zero ganhos sem o radar seria inventado');
});

test('muitos anúncios: 40 por mês, o resto somado, e cabe na gravação', () => {
  const many = [0, 1, 2, 3].flatMap((n) => Array.from({ length: 300 }, (_, i) => g({ n, kind: 'ad', ref_id: `R${i}`, agent_id: `X${i}`, people: i === 299 ? 9 : 2, won: 1 })));
  const w = O.originWrite(R(many), []), ads = w.rows.filter((r) => r.mes === '2026-12' && r.recorte === 'Anúncio ou indicação');
  assert.equal(ads.length, 41);
  assert.deepEqual([ads[0].nome, ads[0].contatos], ['Outros', 260 * 2]);
  assert.equal(ads[1].nome, 'Anúncio R299');
  assert.equal(ads.reduce((t, r) => t + r.contatos, 0), 299 * 2 + 9, 'nada se perde na soma');
  assert.equal(ads.reduce((t, r) => t + r.ganhos, 0), 300);
  const state = S.sheetPrepare(w, { status: 'active', config: { sheets: { spreadsheet_id: 'planilha-ficticia-0001' } } });
  assert.equal(state.next, 'request', state.error);
});

test('tira as linhas nossas que mudaram de recorte, e só elas', () => {
  const now = R([g()]), sheet = [...O.originRows(now), { linha: '2026-12|origem|unknown' }, { linha: ' 2026-11|anuncio|ad:77|x ' }, { linha: '2026-08|origem|unknown' }, { linha: '2026-12|nota' }, { linha: 'minha anotação' }, { linha: '' }, {}];
  assert.deepEqual(O.originWrite(now, sheet).delete_keys, ['2026-12|origem|unknown', '2026-11|anuncio|ad:77|x'], 'mês antigo e anotação de alguém ficam');
  const w = O.originWrite(now, null);
  assert.deepEqual([w.workspace_id, w.tab, w.mode, w.rows.length, w.delete_keys], ['WS1', 'origins', 'write', 4, []]);
  assert.deepEqual(O.originWrite(R([]), [{ linha: '2026-12|total|' }]), { workspace_id: 'WS1', tab: 'origins', mode: 'write', rows: [], delete_keys: ['2026-12|total|'] });
  assert.equal(O.originWrite(R([]), []), null);
});

test('a aba aceita todas as colunas do relatório', () => {
  const [row] = O.originRows(R([g()])), keys = S.SHEET_TABS.origins.columns.map((c) => c.key);
  assert.deepEqual(Object.keys(row).sort(), [...keys].sort());
  assert.ok(S.SHEET_TABS.origins.columns.every((c) => c.owner === 'system'));
  const ids = Object.values(S.SHEET_TABS).map((t) => t.sheet_id);
  assert.equal(new Set(ids).size, ids.length);
});
