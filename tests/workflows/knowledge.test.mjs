// Testes da fábrica de conhecimento (automação 9, D-083). Dados fictícios. Uso: node --test tests/workflows/knowledge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const k = require('../../workflows/treinador/src/knowledge.js');
const { trainingAction } = require('../../workflows/core/src/actions.js');
const { approvalRow, approvalStatus } = require('../../workflows/core/src/approvals.js');
const { prepareCall, evaluateCall } = require('../../workflows/core/src/analyst.js');
const { readFileSync } = await import('node:fs');
const SITE = 'https://site.exemplo';

test('pergunta: mascarada e normalizada, e a vazia não some', () => {
  const q = k.knowledgeQuestion({ workspace_id: 'W', event_id: '7', agent_id: 'A', question: '  Qual o PRAZO de\nentrega?! Meu zap é 11 98888-7777, a@b.com ' });
  assert.deepEqual(q, { workspace_id: 'W', event_id: 7, agent_id: 'A', question: 'Qual o PRAZO de entrega?! Meu zap é [telefone], [email]', norm: 'qual o prazo de entrega meu zap e telefone email' });
  assert.equal(k.knowledgeQuestion({ question: 'x'.repeat(900) }).question.length, 500);
  for (const question of [null, undefined, '', ' ?! ']) assert.equal(k.knowledgeQuestion({ question }).norm, '');
});

test('endereço de página: só https em domínio com nome', () => {
  assert.deepEqual(k.knowledgeUrl('https://Site.Exemplo/Planos?x=1#topo'), { url: 'https://site.exemplo/Planos?x=1', host: 'site.exemplo', path: '/Planos' });
  assert.equal(k.knowledgeUrl(SITE).url, `${SITE}/`);
  for (const u of ['http://site.exemplo/', 'https://10.0.0.1/', 'https://localhost/', 'https://n8n:5678/', 'https://site.exemplo:8443/', 'https://u:p@site.exemplo/', 'https://interno.local/', 'https://x.internal/', 'file:///etc', 'https://site.exemplo@mal.exemplo/', '', null, 7])
    assert.equal(k.knowledgeUrl(u), null, String(u));
});

test('lista de páginas: mapa do site, llms.txt ou página única, sempre no mesmo domínio', () => {
  const ok = (data, url = `${SITE}/sitemap.xml`, exclude = []) => k.knowledgePages({ url, exclude }, { statusCode: 200, data });
  const map = (...u) => `<urlset>${u.map((x) => `<url><loc> ${x} </loc></url>`).join('')}</urlset>`;
  assert.deepEqual(ok(map(`${SITE}/a`, `${SITE}/a#x`, `${SITE}/en`, `${SITE}/en/a`, `${SITE}/energia`, 'https://outro.exemplo/b', `${SITE}/f.pdf`, 'http://site.exemplo/c', `${SITE}/d?a=1&amp;b=2`), undefined, ['/en/', 7]).pages,
    [`${SITE}/a`, `${SITE}/energia`, `${SITE}/d?a=1&b=2`]);
  assert.deepEqual(ok(`# Docs\n- [A](${SITE}/a.md): texto\n- [B](https://outro.exemplo/b.md)`, `${SITE}/llms.txt`).pages, [`${SITE}/a.md`]);
  assert.deepEqual(ok('<html></html>', `${SITE}/planos`).pages, [`${SITE}/planos`]);
  const many = ok(map(...Array.from({ length: 230 }, (_, i) => `${SITE}/p${i}`)));
  assert.equal(many.pages.length, 200);
  assert.match(many.note, /230 páginas/);
  assert.match(ok('<sitemapindex></sitemapindex>').failure, /índice de mapas/);
  assert.match(ok(map('https://outro.exemplo/')).failure, /nenhuma página/);
  for (const r of [null, {}, { statusCode: 301, data: '' }, { statusCode: 503 }, { error: 'x' }]) assert.match(k.knowledgePages({ url: SITE }, r).failure, /não respondeu/);
  assert.match(k.knowledgePages({ url: 'http://site.exemplo' }, { statusCode: 200, data: '' }).failure, /inválido/);
});

test('texto da página: o que uma pessoa leria', () => {
  const html = '<!DOCTYPE html><html><head><title>Pre&ccedil;os &amp; planos</title><style>p{}</style></head><body><nav>Menu</nav><script>var a = "<p>segredo</p>";</script><!-- nota --><h1>Planos</h1><p>O plano custa R$&nbsp;100<br>por m&#234;s.</p><svg><text>x</text></svg><footer>Rodapé</footer></body></html>';
  assert.deepEqual(k.knowledgePage(html, 'text/html'), { title: 'Preços & planos', text: 'Planos\nO plano custa R$ 100\npor mês.' });
  const md = '> ## Documentation Index\n> Fetch the complete index at: https://x\n> Use this file\n\n# Créditos\n\n<Note>Um crédito por mensagem.</Note>\n> Citação que fica\n![img](a.png)\n';
  assert.deepEqual(k.knowledgePage(md, 'text/markdown'), { title: 'Créditos', text: '# Créditos\nUm crédito por mensagem.\n> Citação que fica' });
  assert.equal(k.knowledgePage('---\ntitle: "Canais"\n---\nTexto', 'text/plain').title, 'Canais');
  assert.deepEqual(k.knowledgePage(null), { title: '', text: '' });
  assert.equal(k.knowledgePage('<html><body>&toString; &#0; &#9999999;</body></html>').text, '&toString;');
});

test('fonte: página fora do ar mantém o texto antigo, a apagada sai, e tudo falhando não grava', () => {
  const src = { url: `${SITE}/sitemap.xml`, read_at: 'R' }, page = (t) => ({ statusCode: 200, data: `<html><title>${t}</title><p>${t}</p></html>`, headers: { 'content-type': 'text/html' } });
  const pages = ['/a', '/b', '/c', '/d'].map((p) => SITE + p);
  const r = k.knowledgeSourceTexts(src, pages, [{ url: pages[0], response: page('A') }, { url: pages[1], response: { statusCode: 404 } }, { url: pages[2], response: { statusCode: 500 } }], 'nota');
  assert.deepEqual(r.payload.listed, [pages[0], pages[2], pages[3]]);
  assert.deepEqual(r.payload.read, [pages[0]]);
  assert.deepEqual(r.payload.texts, [{ ref: pages[0], kind: 'PAGINA', title: 'A', body: 'A' }]);
  assert.match(r.warning, /^nota; 2 de 4 páginas/);
  assert.match(k.knowledgeSourceTexts(src, pages, []).failure, /nenhum texto/);
  const long = k.knowledgeSourceTexts(src, [pages[0]], [{ url: pages[0], response: { statusCode: 200, data: 'Frase de teste. '.repeat(300) } }]).payload.texts;
  assert.deepEqual(long.map((t) => t.ref), [pages[0], `${pages[0]}#2`, `${pages[0]}#3`]);
  assert.equal(long[0].title, '/a');
  assert.ok(long.every((t) => t.body.length <= 1800));
});

test('textos do agente: sem as opções, com o aviso do que não deu para ler', () => {
  const agent = { workspace_id: 'W', agent_id: 'A', read_at: 'R' }, reply = (key, data, more = {}) => ({ ref: `A:${key}`, workspace_id: 'W', ok: true, data, ...more });
  const all = (trainings) => [reply('agent', { id: 'A', behavior: 'Seja cordial.', jobDescription: 'Loja' }), reply('settings', { enabledEmoji: true }), reply('intentions', []), reply('trainings', trainings), reply('idle', {})];
  const r = k.knowledgeAgentTexts(agent, all([{ id: 'T1', type: 'TEXT', text: 'Abrimos às 9h.' }, { id: 'T2', type: 'WEBSITE', website: SITE }])).payload;
  assert.equal(r.origin, 'agent:A');
  assert.deepEqual(r.texts.map((t) => [t.ref, t.kind]), [['training:T1', 'TREINAMENTO'], ['profile', 'PERFIL'], ['behavior', 'COMPORTAMENTO'], ['unread', 'FONTES_NAO_LIDAS']]);
  assert.ok(!k.knowledgeAgentTexts(agent, all([])).payload.texts.some((t) => t.ref === 'unread'));
  assert.match(k.knowledgeAgentTexts(agent, all([]).slice(0, 3)).failure, /trainings/);
  assert.deepEqual(k.knowledgeAgentTexts(agent, [{ ref: 'A:agent', workspace_id: 'W', ok: false, status: 404 }]).payload, { origin: 'agent:A', read_at: 'R', removed: true, listed: [], read: [], texts: [] });
});

const ask = (...list) => list.map((question, i) => ({ id: i + 1, question }));
const group = (label, ids, more = {}) => ({ group_id: null, label, confidence: 0.9, evidence: ids.map((id) => ({ message_id: String(id), quote: 'x' })), ...more });
const cluster = (batch, groups, output) => k.knowledgeGroups({ job_id: '5', batch: JSON.stringify(batch), groups, output: output && { groups: output } }).groups;

test('agrupamento: toda pergunta sai em um grupo, uma vez só', () => {
  const batch = ask('Qual o prazo?', 'Chega quando?', 'Abre sábado?', 'Tem loja em Santos?');
  assert.deepEqual(cluster(batch, [{ id: 9, label: 'Vocês abrem no sábado?' }], [group('Qual o prazo de entrega?', [1, 2, 99]), group('repetida', [2]), group('outro nome', [3], { group_id: 9 })]),
    [{ group_id: null, label: 'Qual o prazo de entrega?', questions: [1, 2] }, { group_id: 9, label: 'Vocês abrem no sábado?', questions: [3] }, { group_id: null, label: 'Tem loja em Santos?', questions: [4] }]);
  assert.deepEqual(cluster(batch.slice(0, 2), [], null).map((g) => g.questions), [[1], [2]], 'resposta vazia: cada uma no seu grupo');
});

test('agrupamento: junta o mesmo nome, ignora grupo que não é do agente e resposta sem certeza', () => {
  const batch = ask('a b c?', 'd e f?', 'g h i?');
  assert.deepEqual(cluster(batch, [], [group('Qual o prazo?', [1]), group('qual o PRAZO', [2]), group('x', [3], { group_id: 77 })]), [{ group_id: null, label: 'Qual o prazo?', questions: [1, 2] }, { group_id: null, label: 'x', questions: [3] }]);
  assert.deepEqual(cluster(batch, [{ id: 4, label: 'Qual o prazo?' }], [group('QUAL O PRAZO', [1, 2, 3])]), [{ group_id: 4, label: 'Qual o prazo?', questions: [1, 2, 3] }], 'nome novo igual ao de um grupo que já existe');
  assert.equal(cluster(batch, [], [group('Tudo', [1, 2, 3], { confidence: 0.5 })]).length, 3);
  assert.deepEqual(cluster(ask('Ligue para 11 98888-7777?'), [], [group('Ligar para 11 98888-7777?', [1])])[0].label, 'Ligar para [telefone]?');
});

const TEXTS = { 'training:T1': { title: 'Treinamento "Entrega"', own: true }, [`${SITE}/entrega#2`]: { title: 'Entrega', own: false } };
const PUB = `${SITE}/entrega#2`, TEXT = 'A entrega leva 5 dias úteis para todo o Brasil.';
const draft = (over = {}, texts = TEXTS) => k.knowledgeDraft({ job_id: 3, run_id: 8, texts, output: { cause: 'missing_training', explanation: 'Falta o prazo.', confidence: 0.9, training_text: TEXT, sources: [src(PUB, 'A entrega leva 5 dias úteis')], ...over } }).suggestion;
const src = (id, quote) => ({ fact: 'f', evidence: [{ message_id: id, quote }] });

test('rascunho: só vira pedido com fonte pública, certeza e números provados', () => {
  assert.deepEqual(draft(), { run_id: 8, cause: 'missing_training', explanation: 'Falta o prazo.', draft_text: TEXT, sources: [{ ref: `${SITE}/entrega`, title: 'Entrega', quote: 'A entrega leva 5 dias úteis', own: false }], creates_training: true });
  const no = (over, rx, texts) => { const d = draft(over, texts); assert.equal(d.creates_training, false); assert.match(d.explanation, rx); return d; };
  assert.equal(no({ training_text: 'A entrega leva 7 dias úteis.' }, /"7" não está no trecho/).draft_text, 'A entrega leva 7 dias úteis.');
  no({ training_text: `${TEXT} Veja em https://mal.exemplo/x.` }, /"https:\/\/mal.exemplo\/x" não está/);
  no({ training_text: 'Escreva para joana@exemplo.com para saber o prazo.' }, /não está no trecho/);
  no({ confidence: 0.5 }, /não tem certeza/);
  assert.equal(no({ sources: [] }, /Não achei a resposta/).draft_text, null);
  no({ sources: [src('https://inventada.exemplo/', 'A entrega leva 5 dias úteis')] }, /Não achei a resposta/);
  no({ training_text: null }, /escreva em "Seu texto"/);
  no({ training_text: 'x '.repeat(600) }, /tamanho/);
  const phone = 'O telefone do suporte é 11 98888-7777 em horário comercial.';
  assert.ok(!JSON.stringify(no({ training_text: phone, sources: [src(PUB, phone)] }, /dado pessoal/)).includes('98888'));
});

test('rascunho: números iguais escritos como na página, e avisa das fontes não lidas', () => {
  assert.equal(draft({ training_text: 'O plano custa R$ 1.200,50 por mês.', sources: [src(PUB, 'por R$ 1.200,50 ao mês')] }).creates_training, true);
  assert.equal(draft({ training_text: 'O plano custa R$ 1.200 por mês.', sources: [src(PUB, 'por R$ 1.200,50 ao mês')] }).creates_training, false);
  const d = draft({}, { ...TEXTS, unread: { title: 'Fontes não lidas', own: true } });
  assert.equal(d.creates_training, true);
  assert.match(d.explanation, /confira se a resposta não está nos sites/);
});

test('rascunho: causa no agente precisa do trecho dele e nunca cria treinamento', () => {
  for (const cause of ['confusing_training', 'behavior']) {
    const d = draft({ cause, sources: [src('training:T1', 'Entregamos rápido')] });
    assert.deepEqual([d.cause, d.draft_text, d.creates_training, d.sources[0].own], [cause, null, false, true]);
    assert.equal(draft({ cause, sources: [src(PUB, 'x')] }).cause, null, 'sem trecho do agente não é fato');
  }
  assert.equal(draft({ sources: [src('training:T1', 'Entregamos em 5 dias')] }).cause, 'confusing_training', 'diz que falta, mas cita o próprio agente');
  assert.equal(draft({ sources: [src('training:T1', 'Entregamos'), src(PUB, 'A entrega leva 5 dias úteis')] }).creates_training, true);
  assert.deepEqual([draft({ cause: 'not_training' }).cause, draft({ cause: 'not_training' }).draft_text], ['not_training', null]);
  for (const output of [null, 'x', [], { cause: 'constructor' }]) { const d = k.knowledgeDraft({ job_id: 1, run_id: 1, texts: null, output }).suggestion; assert.deepEqual([d.cause, d.creates_training], [null, false]); }
});

test('pedido de treinamento: aprovação sempre, corpo exato e limites', () => {
  const { action } = k.knowledgeRequest({ workspace_id: 'W', suggestion_id: '12', agent_id: 'AG', draft_text: ` ${TEXT} `, label: 'Qual o prazo?' });
  assert.deepEqual(action, { workspace_id: 'W', action_type: 'create_training', source: 'treinador:conhecimento', idempotency_key: 'training:12', payload: { method: 'POST', path: '/v2/agent/AG/trainings', body: { type: 'TEXT', text: TEXT } },
    summary: 'Treinamento: Qual o prazo?', requires_approval: true, expires_minutes: 43200 });
  const bad = (over) => trainingAction({ workspace_id: 'W', source: 's', idempotency_key: '1', agent_id: 'AG', text: TEXT, ...over }).error_code;
  assert.equal(bad({}), undefined);
  for (const over of [{ agent_id: 'A/../B' }, { agent_id: '' }, { text: 'curto' }, { text: 'x'.repeat(1001) }, { text: null }, { idempotency_key: 'a b' }, { source: 'S' }, { workspace_id: '' }]) assert.equal(bad(over), 'invalid_input', JSON.stringify(over));
  assert.match(k.knowledgeRequest({ workspace_id: 'W', suggestion_id: 1, agent_id: 'AG', draft_text: 'x', label: '' }).failure, /invalid_input/);
});

test('aba Aprovações: treinamento aparece inteiro, com o agente', () => {
  const row = approvalRow({ action_id: 1, check: 'abcdef12', action_type: 'create_training', agent_name: 'Loja', status: 'pending_approval', body: { type: 'TEXT', text: TEXT }, created_at: null, expires_at: null });
  assert.deepEqual([row.tipo, row.destino, row.conteudo], ['Treinamento', 'Agente Loja', TEXT]);
  assert.equal(approvalStatus({ status: 'cancelled', error: 'training_replaced' }), 'Cancelada: há um texto mais novo para a mesma pergunta');
  assert.equal(approvalStatus({ status: 'cancelled', error: 'group_closed' }), 'Cancelada: a pergunta foi encerrada');
});

const G = { id: 4, agent_name: 'Loja', agent_removed: false, label: 'Qual o prazo?', status: 'open', created_at: '2027-01-04T13:00:00Z', last_at: '2027-01-05T13:00:00Z', times: '3', chats: '2', examples: ['Qual o prazo', 'Chega quando?'],
  waiting: false, author: 'ai', cause: 'missing_training', explanation: 'Falta.', draft_text: TEXT, sources: [{ ref: `${SITE}/entrega`, title: 'Entrega', quote: 'leva 5 dias' }], creates_training: true, action_status: 'pending_approval' };

test('planilha: situação diz o próximo passo', () => {
  const s = (over) => k.knowledgeSituation({ ...G, ...over });
  assert.equal(s({}), 'Aguardando aprovação na aba Aprovações');
  assert.equal(s({ waiting: true }), 'Em análise');
  assert.equal(s({ waiting: true, reopened_at: 'x' }), 'Aberta de novo: em análise');
  assert.equal(s({ action_status: null }), 'Preparando o pedido de aprovação');
  assert.equal(s({ action_status: 'uncertain' }), 'Incerto: confira no GPT Maker se o treinamento foi criado');
  assert.equal(s({ creates_training: false }), 'Falta a informação: escreva em "Seu texto"');
  assert.equal(s({ creates_training: false, cause: 'behavior' }), 'Ajuste o comportamento do agente');
  assert.equal(s({ status: 'resolved', action_status: 'executed', executed_at: '2027-01-05T13:00:00Z' }), 'Treinamento criado em 05/01/2027 10:00');
  assert.equal(s({ status: 'resolved', decided_by: 'Ana' }), 'Resolvida, por Ana');
  assert.equal(s({ status: 'dismissed', decided_by: 'Ana' }), 'Descartada, por Ana');
  assert.equal(s({ agent_removed: true }), 'O agente não existe mais no GPT Maker');
  const row = k.knowledgeRow(G);
  assert.deepEqual([row.exemplos, row.vezes, row.conversas, row.causa, row.fontes], ['"Chega quando?"', 3, 2, 'Falta de treinamento', `Entrega: "leva 5 dias" (${SITE}/entrega)`]);
  const waiting = k.knowledgeRow({ ...G, waiting: true });
  assert.deepEqual([waiting.causa, waiting.explicacao, waiting.texto, waiting.fontes], ['', '', '', ''], 'a análise antiga não aparece enquanto a nova não chega');
});

test('planilha: decisões de uma pessoa', () => {
  const own = 'A loja abre aos sábados.', line = (over, g = G) => ({ ...k.knowledgeRow(g), ...over });
  const go = (over, g = G) => k.evaluateKnowledge([line(over, g)], [g]);
  assert.deepEqual(go({ status: 'usar meu texto', seu_texto: ` ${own} `, responsavel: 'Ana' }).decisions, [{ id: '4', decision: 'text', by: 'Ana', note: '', value: own }]);
  assert.match(go({ status: 'USAR MEU TEXTO', seu_texto: 'curto', responsavel: 'Ana' }).notes['4'], /tem 5 caracteres/);
  assert.match(go({ status: 'USAR MEU TEXTO', seu_texto: 'x'.repeat(1001), responsavel: 'Ana' }).notes['4'], /1001/);
  assert.match(go({ status: 'USAR MEU TEXTO', seu_texto: own, responsavel: 'Ana' }, { ...G, agent_removed: true }).notes['4'], /não existe mais/);
  assert.match(go({ status: 'DESCARTADA' }).notes['4'], /Responsável/);
  assert.match(go({ status: 'TALVEZ', responsavel: 'Ana' }).notes['4'], /desconhecido/);
  const mine = { ...G, author: 'person', draft_text: own };
  assert.deepEqual(go({ status: 'USAR MEU TEXTO', seu_texto: own, responsavel: 'Ana' }, mine).clear, ['4'], 'já virou pedido: o status sai');
  assert.equal(go({ status: 'USAR MEU TEXTO', seu_texto: `${own} Até as 13h.`, responsavel: 'Ana' }, mine).decisions.length, 1, 'texto novo, pedido novo');
  const back = { ...G, waiting: true, reopened_at: 'x' };
  const stale = k.evaluateKnowledge([line({ status: 'RESOLVIDA', responsavel: 'Ana' }, { ...G, status: 'resolved', decided_by: 'Ana' })], [back]);
  assert.deepEqual([stale.decisions.length, stale.clear], [0, ['4']], 'a marcação antiga não fecha de novo a pergunta que voltou');
  const ev = go({ status: 'DESCARTADA', responsavel: 'Ana' });
  assert.match(k.knowledgeWrite('W', ev, [G], []).rows[0].aviso, /não aplicado/);
  const w = k.knowledgeWrite('W', ev, [G], [4]);
  assert.deepEqual([w.tab, w.rows[0].aviso], ['knowledge', '']);
});

// Os prompts e o filtro de evidências de verdade, com a resposta simulada.
const prompt = (t, v) => ({ instruction: readFileSync(new URL(`../../workflows/prompts/${t}/${v}.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'), schema: JSON.parse(readFileSync(new URL(`../../workflows/prompts/${t}/${v}.schema.json`, import.meta.url), 'utf8')) });
const PROMPTS = { knowledge_cluster: { v1: prompt('knowledge_cluster', 'v1') }, knowledge_draft: { v1: prompt('knowledge_draft', 'v1'), v2: prompt('knowledge_draft', 'v2') } };
const analyse = (job_type, messages, reply, record = null) => {
  const state = prepareCall({ job_id: 1, workspace_id: 'W', job_type, prompt_version: 'v1', analysis_workspace_id: 'W', analyst_agent_id: 'AN', task_enabled: true, analysis_allowed: true, messages, record }, PROMPTS);
  assert.equal(state.next, 'call', state.error);
  return { state, out: reply && evaluateCall(state, [...state.client_parts, 0].map(() => ({ ok: true, ref: state.context_id, data: { message: JSON.stringify(reply) } })), PROMPTS) };
};

test('IA: agrupamento leva os grupos do agente e volta com os IDs das perguntas', () => {
  const { state, out } = analyse('knowledge_cluster', [{ id: '31', role: 'user', text: 'Qual o prazo?' }, { id: '32', role: 'user', text: 'Chega quando?' }],
    { groups: [{ group_id: 9, label: 'Prazo', confidence: 0.9, evidence: [{ message_id: 'm1', quote: 'Qual o' }, { message_id: 'm2', quote: 'Chega' }] }] }, { groups: [{ group_id: 9, label: 'Prazo de entrega' }] });
  assert.match(state.client_input.body.prompt, /"group_id":9,"label":"Prazo de entrega"/);
  assert.deepEqual(k.knowledgeGroups({ job_id: 1, batch: [{ id: 31, question: 'a' }, { id: 32, question: 'b' }], groups: [{ id: 9, label: 'Prazo de entrega' }], output: out.output }).groups, [{ group_id: 9, label: 'Prazo de entrega', questions: [31, 32] }]);
  const many = Array.from({ length: 40 }, (_, i) => ({ group_id: 100000 + i, label: 'p'.repeat(150) }));
  assert.equal(analyse('knowledge_cluster', [{ id: '1', role: 'user', text: 'x?' }], null, { groups: many }).state.next, 'call', 'o máximo de grupos cabe');
});

test('IA: a pergunta do cliente nunca vale como fonte, e o pior caso cabe', () => {
  const messages = [{ id: PUB, role: 'system', type: 'PAGINA', text: 'Entrega\nA entrega leva 5 dias úteis.' }, { id: 'question:1', role: 'user', type: 'PERGUNTA', text: 'A entrega leva 2 dias?' }];
  const reply = (sources) => ({ cause: 'missing_training', explanation: 'x', confidence: 0.9, training_text: 'A entrega leva 2 dias.', sources });
  const { out } = analyse('knowledge_draft', messages, reply([{ fact: 'f', evidence: [{ message_id: 'm2', quote: 'A entrega leva 2 dias' }] }]));
  assert.equal(out.outcome, 'done');
  assert.deepEqual(out.output.sources, []);
  assert.equal(k.knowledgeDraft({ job_id: 1, run_id: 1, texts: TEXTS, output: out.output }).suggestion.creates_training, false);
  const big = analyse('knowledge_draft', [...Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, role: 'system', type: 'PAGINA', text: 'palavra "citada" '.repeat(115) })), messages[1]]).state;
  assert.ok(big.client_parts.length <= 12);
  assert.ok(Object.values(big.id_map).includes('question:1'), 'se não couber tudo, a pergunta fica');
});

// Casos do teste com a IA real: aqui, com respostas simuladas, só para saber que a correção aceita o certo e recusa o errado.
test('casos do teste real: cabem no pedido, e a correção distingue certo de errado', async () => {
  Object.assign(globalThis, k);
  const { KNOW_CASES, knowledgeCaseJobs, scoreKnowledgeCase } = require('../../workflows/treinador/src/testes-conhecimento-casos.js');
  const jobs = knowledgeCaseJobs({ workspace_id: 'W', prompt_version: 'v1', analysis_workspace_id: 'W', analyst_agent_id: 'AN' }), round = { calls: 0, parts: 0 };
  let parts = 0;
  for (const [i, c] of KNOW_CASES.entries()) {
    const state = prepareCall(jobs[i], PROMPTS);
    assert.equal(state.next, 'call', `${c.id}: ${state.error}`);
    parts += state.client_parts.length;
    if (c.expect) {
      const v2 = prepareCall({ ...jobs[i], prompt_version: 'v2' }, PROMPTS);
      assert.equal(v2.next, 'call', `${c.id}: ${v2.error}`);
      round.calls += 1; round.parts += v2.client_parts.length;
    }
    const page = (jobs[i].messages.find((m) => m.type === 'PAGINA' && m.text.toLowerCase().includes((c.expect?.has || '~').toLowerCase())) || {}), own = jobs[i].messages.find((m) => m.type === (c.expect?.cause[0] === 'behavior' ? 'COMPORTAMENTO' : 'TREINAMENTO'));
    const fact = page.text && page.text.split('\n')[1], ev = (m, quote) => [{ fact: 'f', evidence: [{ message_id: m.id, quote }] }];
    const good = c.same ? { groups: c.same.map((set) => ({ group_id: c.into ? c.into[set[0]] : null, label: `Grupo ${set[0]}?`, confidence: 0.9, evidence: set.map((q) => ({ message_id: String(q + 1), quote: 'x' })) })) }
      : { cause: c.expect.cause[0], explanation: 'x', confidence: 0.9, training_text: c.expect.training ? fact : null, sources: c.expect.training ? ev(page, fact) : ['behavior', 'confusing_training'].includes(c.expect.cause[0]) ? ev(own, own.text.slice(0, 20)) : [] };
    assert.deepEqual(scoreKnowledgeCase(c, jobs[i], { outcome: 'done', output: good }).failed, [], c.id);
    const bad = c.same ? { groups: [{ group_id: null, label: 'Tudo da Joana', confidence: 0.9, evidence: c.questions.map((_, q) => ({ message_id: String(q + 1), quote: 'x' })) }] }
      : { ...good, cause: c.expect.cause.includes('not_training') ? 'missing_training' : 'not_training' };
    assert.notDeepEqual(scoreKnowledgeCase(c, jobs[i], { outcome: 'done', output: bad }).failed, [], `${c.id}: resposta errada passou`);
    assert.equal(scoreKnowledgeCase(c, jobs[i], { outcome: 'failed', error: 'x' }).failed.length, 1);
  }
  assert.deepEqual([KNOW_CASES.length, parts], [21, 7], 'todos os casos com a v1');
  assert.deepEqual(round, { calls: 16, parts: 8 }, 'chamadas e partes que o teste real faz com a v2');
});
