// Fábrica de conhecimento (automação 9, D-083). Funções puras: testadas em tests/workflows/knowledge.test.mjs e embutidas em
// GPTM | TREINADOR | CONHECIMENTO | FONTES, REGISTRO e SUGESTAO (mask, actions, sheets, approvals e decisions de core/src e auditor.js antes).
//
// Perguntas que o agente não soube responder → grupos → causa e rascunho com fonte → aprovação de uma pessoa → treinamento novo.
// A IA lê só textos do agente e páginas públicas configuradas. Nada é criado sem aprovação, e nada existente é alterado.

const knMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const knDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const knCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure } : require('../../core/src/decisions.js');
const knAgent = typeof auditRead === 'function' ? { auditRequests, auditRead, auditItems, auditChunks } : require('./auditor.js');
const knAction = typeof trainingAction === 'function' ? trainingAction : require('../../core/src/actions.js').trainingAction;

const KNOW_WHO = (name) => ({ workflow: `GPTM | TREINADOR | CONHECIMENTO | ${name}`, prefix: `conhecimento:${name.toLowerCase()}`, label: `CONHECIMENTO ${name}` });
const KNOW_LIMITS = { groups_week: 10, pages: 200, text_min: 15, text_max: 1000 };
const KNOW_MIN_CONFIDENCE = 0.6;
const KNOW_CAUSE = { missing_training: 'Falta de treinamento', confusing_training: 'Treinamento confuso', behavior: 'Comportamento do agente', not_training: 'Não é caso de treinamento' };

const knJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const knObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const knList = (v) => { const x = knJson(v); return Array.isArray(x) ? x : []; };
const knLine = (v, max) => { const t = knMask(String(v ?? '').replace(/\s+/g, ' ').trim()); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const knBase = (ref) => String(ref).replace(/#\d+$/, '');
// Pergunta idêntica: sem acento, caixa nem pontuação.
const knNorm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- perguntas ----------
// e: linha de knowledge-questions-new.sql. Sem texto, a linha é gravada do mesmo jeito (o aviso não volta toda vez) e nunca é agrupada.
function knowledgeQuestion(e) {
  const question = knLine(e.question, 500);
  return { workspace_id: e.workspace_id, event_id: Number(e.event_id), agent_id: e.agent_id, question, norm: knNorm(question) };
}

// ---------- textos do agente ----------
// Os mesmos textos da auditoria (D-082). As opções do agente não respondem pergunta: fica só o aviso do que não deu para ler.
function knowledgeAgentTexts(agent, results) {
  const read = knAgent.auditRead(agent, results), base = { origin: `agent:${agent.agent_id}`, read_at: agent.read_at };
  if (read.failure) return { failure: read.failure };
  if (read.removed) return { payload: Object.assign(base, { removed: true, listed: [], read: [], texts: [] }) };
  const unread = read.raw.trainings.filter((t) => ['WEBSITE', 'VIDEO', 'DOCUMENT'].includes(t.type)).length;
  const texts = knAgent.auditItems(read.raw).filter((i) => i.type !== 'CONFIGURACAO').map((i) => ({ ref: i.id, kind: i.type, title: i.label, body: i.text }));
  if (unread) texts.push({ ref: 'unread', kind: 'FONTES_NAO_LIDAS', title: 'Fontes não lidas', body: `O agente também usa ${unread === 1 ? 'um site, vídeo ou documento' : `${unread} sites, vídeos ou documentos`} como treinamento. O conteúdo não pôde ser lido.` });
  return { payload: Object.assign(base, { removed: false, listed: [], read: [], texts }) };
}

// ---------- páginas públicas ----------
// Só https, num domínio com nome, sem usuário, porta nem âncora: a lista de páginas vem de fora.
function knowledgeUrl(value) {
  const m = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24})(\/[^\s#"'<>\\]*)?(?:#\S*)?$/i.exec(String(value ?? '').trim());
  if (!m || /\.(?:local|internal|localhost|lan|home)$/i.test(m[1])) return null;
  return { url: `https://${m[1].toLowerCase()}${m[2] || '/'}`, host: m[1].toLowerCase(), path: (m[2] || '/').split('?')[0] };
}

const KN_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', deg: '°', ordm: 'º', ordf: 'ª',
  ...Object.fromEntries('aacute:á agrave:à acirc:â atilde:ã eacute:é ecirc:ê iacute:í oacute:ó ocirc:ô otilde:õ uacute:ú uuml:ü ccedil:ç Aacute:Á Agrave:À Acirc:Â Atilde:Ã Eacute:É Ecirc:Ê Iacute:Í Oacute:Ó Ocirc:Ô Otilde:Õ Uacute:Ú Ccedil:Ç'.split(' ').map((x) => x.split(':'))) };
function knEntities(t) {
  return t.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, k) => {
    if (k[0] !== '#') return Object.prototype.hasOwnProperty.call(KN_ENTITIES, k) ? KN_ENTITIES[k] : all;
    const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : Number(k.slice(1));
    return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : ' ';
  });
}
const knLines = (t) => t.split('\n').map((l) => l.replace(/[\s\u00a0\u200b]+/g, ' ').trim()).filter(Boolean).join('\n');

// body de uma página → { title, text }. HTML: o que uma pessoa leria, sem menus e rodapé. Markdown: sem cabeçalho técnico nem componentes.
function knowledgePage(body, type) {
  const raw = String(body ?? '').replace(/\r\n?/g, '\n');
  if (/html/i.test(type || '') || /^\s*(?:<!doctype html|<html)/i.test(raw)) {
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
    const clean = raw.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|head|title|nav|footer|template|iframe|form)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(?:br|hr)\b[^>]*>|<\/(?:p|div|li|h[1-6]|tr|section|article|header|ul|ol|table|dt|dd|blockquote|button)\s*>/gi, '\n').replace(/<[^>]*>/g, ' ');
    return { title: knLine(knEntities(title ? title[1] : ''), 120), text: knLines(knEntities(clean)) };
  }
  const front = /^\s*---\n([\s\S]*?)\n---\n/.exec(raw);
  const text = knLines((front ? raw.slice(front[0].length) : raw).replace(/^(?:>.*\n)*>\s*(?:##\s*)?Documentation Index[^\n]*\n(?:>.*(?:\n|$))*/gim, '').replace(/<\/?[A-Z][A-Za-z]*(?:\s[^<>]*)?\/?>/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' '));
  const title = (front && /^title:\s*["']?(.+?)["']?\s*$/m.exec(front[1])) || /^#\s+(.+)$/m.exec(text);
  return { title: knLine(title ? title[1] : '', 120), text };
}

const knBody = (r) => (knObj(r) ? (typeof r.data === 'string' ? r.data : typeof r.body === 'string' ? r.body : '') : '');
const knType = (r) => String((knObj(r) && knObj(r.headers) && r.headers['content-type']) || '');

// source: linha de knowledge-sources-due.sql; r: resposta do endereço dela. Mapa do site (sitemap.xml) e llms.txt viram a lista de páginas do
// mesmo domínio; outro endereço é a própria página. Devolve { pages, note } ou { failure }.
function knowledgePages(source, r) {
  const home = knowledgeUrl(source.url);
  if (!home) return { failure: 'endereço inválido na configuração: use https e um domínio' };
  if (!knObj(r) || r.statusCode !== 200) return { failure: `não respondeu como esperado (${(knObj(r) && r.statusCode) || 'sem resposta'})` };
  const body = knBody(r);
  if (/<sitemapindex\b/i.test(body)) return { failure: 'o endereço é um índice de mapas: cadastre cada mapa como uma fonte' };
  const list = /<urlset\b/i.test(body) ? [...body.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => knEntities(m[1]))
    : /\/llms(?:-full)?\.txt$/i.test(home.path) ? [...body.matchAll(/\]\((https:\/\/[^)\s]+)\)/g)].map((m) => m[1]) : [home.url];
  const skip = knList(source.exclude).filter((x) => typeof x === 'string' && x.startsWith('/')).map((x) => x.replace(/\/+$/, ''));
  const pages = [...new Map(list.map(knowledgeUrl).filter((u) => u && u.host === home.host && !/\.(?:xml|pdf|png|jpe?g|webp|gif|svg|zip|mp4|json)$/i.test(u.path)
    && !skip.some((s) => u.path === s || u.path.startsWith(`${s}/`))).map((u) => [u.url, u.url])).values()];
  if (!pages.length) return { failure: 'a lista não tem nenhuma página do mesmo domínio' };
  return { pages: pages.slice(0, KNOW_LIMITS.pages), note: pages.length > KNOW_LIMITS.pages ? `a lista tem ${pages.length} páginas: só as ${KNOW_LIMITS.pages} primeiras foram lidas` : null };
}

// got: [{ url, response }], uma por página. Página fora do ar mantém o texto da semana passada; a que não existe mais sai.
function knowledgeSourceTexts(source, pages, got, note = null) {
  const byUrl = new Map(got.map((g) => [g.url, g.response])), listed = [], read = [], texts = [], failed = [];
  for (const url of pages) {
    const r = byUrl.get(url), status = knObj(r) ? r.statusCode : null;
    if (status === 404 || status === 410) continue;
    listed.push(url);
    if (status !== 200) { failed.push(url); continue; }
    const page = knowledgePage(knBody(r), knType(r)), title = page.title || knowledgeUrl(url).path;
    read.push(url);
    knAgent.auditChunks(page.text).forEach((body, k) => texts.push({ ref: k ? `${url}#${k + 1}` : url, kind: 'PAGINA', title, body }));
  }
  if (!texts.length) return { failure: `nenhum texto lido em ${pages.length} ${pages.length === 1 ? 'página' : 'páginas'}` };
  const notes = [note, failed.length ? `${failed.length} de ${pages.length} páginas não responderam, e fica o texto anterior: ${failed.slice(0, 3).join(', ')}` : null].filter(Boolean);
  return { payload: { origin: source.url, read_at: source.read_at, removed: false, listed, read, texts }, warning: notes.join('; ') || null };
}

// ---------- resposta da IA ----------
// job: linha de knowledge-results.sql. Toda pergunta enviada sai com um grupo: a que a IA deixou de fora, ou juntou sem certeza, fica sozinha.
function knowledgeGroups(job) {
  const output = knJson(job.output), batch = new Map(knList(job.batch).map((q) => [String(q.id), q])), taken = new Set(), out = new Map();
  const known = new Map(knList(job.groups).map((g) => [Number(g.id), g])), byLabel = new Map([...known.values()].map((g) => [knNorm(g.label), Number(g.id)]));
  const put = (groupId, label, ids) => {
    const id = known.has(Number(groupId)) ? Number(groupId) : byLabel.get(knNorm(label)) || null, key = id || `new:${knNorm(label)}`;
    if (!out.has(key)) out.set(key, { group_id: id, label: id ? known.get(id).label : label, questions: [] });
    for (const q of ids) { taken.add(q); out.get(key).questions.push(Number(q)); }
  };
  for (const g of knObj(output) ? knList(output.groups) : []) {
    const ids = [...new Set(knList(g.evidence).map((e) => String(e.message_id)))].filter((id) => batch.has(id) && !taken.has(id)), label = knLine(g.label, 200);
    if (ids.length && knNorm(label) && Number(g.confidence) >= KNOW_MIN_CONFIDENCE) put(g.group_id, label, ids);
  }
  for (const [id, q] of batch) if (!taken.has(id)) put(null, knLine(q.question, 200), [id]);
  return { job_id: Number(job.job_id), groups: [...out.values()] };
}

// Número, endereço e e-mail do texto que não estão em nenhum trecho citado: o texto não vira pedido.
function knowledgeUnproved(text, quotes) {
  const all = quotes.join('\n').toLowerCase(), numbers = (t) => [...t.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => m[0]), proved = new Set(numbers(all));
  const links = [...text.toLowerCase().matchAll(/(?:https?:\/\/|www\.)[^\s),;]+|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)].map((m) => m[0].replace(/[.]+$/, ''));
  return [...new Set([...links.filter((l) => !all.includes(l)), ...numbers(text).filter((n) => !proved.has(n))])];
}

// job: linha de knowledge-results.sql. Só vira pedido o texto com fonte pública citada; o resto é explicação para a pessoa.
function knowledgeDraft(job) {
  const output = knObj(knJson(job.output)) ? knJson(job.output) : {}, texts = knJson(job.texts) || {}, seen = new Set(), sources = [], quotes = [];
  const has = (ref) => Object.prototype.hasOwnProperty.call(texts, ref);
  for (const e of knList(output.sources).flatMap((s) => knList(s.evidence))) {
    const ref = String(e.message_id), key = `${knBase(ref)}\n${knNorm(e.quote)}`;
    if (!has(ref) || seen.has(key)) continue;
    seen.add(key);
    quotes.push([texts[ref].own === true, String(e.quote)]);
    if (sources.length < 8) sources.push({ ref: knBase(ref), title: texts[ref].title, quote: knLine(e.quote, 300), own: texts[ref].own === true });
  }
  const pub = quotes.filter(([own]) => !own).map(([, q]) => q), mine = quotes.some(([own]) => own), sure = Number(output.confidence) >= KNOW_MIN_CONFIDENCE;
  let cause = Object.prototype.hasOwnProperty.call(KNOW_CAUSE, output.cause) ? output.cause : null, draft = null, creates = false;
  const notes = [];
  const text = typeof output.training_text === 'string' ? output.training_text.replace(/\s*\n\s*/g, '\n').trim() : '';
  // Causa que aponta um texto do agente precisa mostrar qual: sem o trecho, não é fato.
  if (['confusing_training', 'behavior'].includes(cause) && !mine) { cause = null; notes.push('A IA não mostrou em qual texto do agente está o problema: confira.'); }
  // "Falta" com a resposta citada do próprio agente: ele já tem a informação.
  if (cause === 'missing_training' && !pub.length && mine) { cause = 'confusing_training'; notes.push('A informação já aparece nos textos do agente: ajuste o que existe em vez de criar outro.'); }
  if (cause === 'missing_training') {
    const unproved = text ? knowledgeUnproved(text, pub) : [];
    if (!text || !pub.length) notes.push('Não achei a resposta nas páginas públicas: escreva em "Seu texto".');
    else if (text.length < KNOW_LIMITS.text_min || text.length > KNOW_LIMITS.text_max) notes.push(`O texto da IA passou do tamanho de um treinamento: escreva em "Seu texto", com até ${KNOW_LIMITS.text_max} caracteres.`);
    else {
      draft = text;
      if (knMask(text) !== text || unproved.length) notes.push(`O texto não virou pedido: ${unproved.length ? `"${knLine(unproved[0], 60)}" não está no trecho citado` : 'parece ter dado pessoal'}. Confira e use "Seu texto".`);
      else if (!sure) notes.push('O texto não virou pedido: a IA não tem certeza de que ele responde à pergunta. Confira e use "Seu texto".');
      else creates = true;
    }
    if (has('unread')) notes.push('Antes, confira se a resposta não está nos sites, vídeos ou documentos do agente, que não consigo ler.');
  }
  return { job_id: Number(job.job_id), suggestion: { run_id: Number(job.run_id), cause, explanation: [knLine(output.explanation, 600), ...notes].filter(Boolean).join(' '), draft_text: draft === null ? null : knMask(draft), sources, creates_training: creates } };
}

const knowledgeApply = (job) => ({ workspace_id: job.workspace_id, payload: JSON.stringify(job.job_type === 'knowledge_cluster' ? knowledgeGroups(job) : knowledgeDraft(job)) });

// ---------- pedido de aprovação ----------
// s: linha de knowledge-to-request.sql. Uma ação por sugestão, sempre pendente de aprovação.
function knowledgeRequest(s) {
  const r = knAction({ workspace_id: s.workspace_id, source: 'treinador:conhecimento', idempotency_key: String(s.suggestion_id), agent_id: s.agent_id, text: s.draft_text, summary: `Treinamento: ${s.label}` });
  return r.ok ? { action: r.actions[0] } : { failure: `${r.error_code}: ${r.error}` };
}

// ---------- planilha ----------
function knowledgeSituation(g) {
  const by = `por ${g.decided_by}`;
  if (g.status === 'resolved') return g.action_status === 'executed' && g.executed_at ? `Treinamento criado em ${knDate(g.executed_at)}` : `Resolvida, ${by}`;
  if (g.status === 'dismissed') return `Descartada, ${by}`;
  if (g.agent_removed) return 'O agente não existe mais no GPT Maker';
  if (g.waiting) return g.reopened_at ? 'Aberta de novo: em análise' : 'Em análise';
  if (!g.creates_training) return { confusing_training: 'Ajuste o treinamento que já existe', behavior: 'Ajuste o comportamento do agente', not_training: 'Não se resolve com treinamento' }[g.cause] || 'Falta a informação: escreva em "Seu texto"';
  return { pending_approval: 'Aguardando aprovação na aba Aprovações', approved: 'Aprovado: criando o treinamento', executing: 'Aprovado: criando o treinamento', sending: 'Aprovado: criando o treinamento', executed: 'Treinamento criado',
    failed: 'Falhou: o treinamento não foi criado', uncertain: 'Incerto: confira no GPT Maker se o treinamento foi criado', expired: 'O pedido venceu sem decisão', rejected: 'Pedido rejeitado', cancelled: 'Pedido cancelado' }[g.action_status] || 'Preparando o pedido de aprovação';
}
function knowledgeRow(g) {
  const show = !g.waiting;
  return { group_id: String(g.id), primeira_vez: knDate(g.created_at), agente: g.agent_name || '', pergunta: g.label,
    exemplos: knList(g.examples).filter((q) => knNorm(q) !== knNorm(g.label)).map((q) => `"${q}"`).join('\n'), vezes: Number(g.times) || 0, conversas: Number(g.chats) || 0, ultima_vez: knDate(g.last_at),
    causa: show ? KNOW_CAUSE[g.cause] || 'Não identificada' : '', explicacao: (show && g.explanation) || '', texto: (show && g.draft_text) || '',
    fontes: show ? knList(g.sources).map((s) => `${s.title}: "${s.quote}"${/^https:/.test(s.ref) ? ` (${s.ref})` : ''}`).join('\n') : '', situacao: knowledgeSituation(g) };
}

const KNOW_SHEET = {
  key: 'group_id', mark: 'primeira_vez', field: 'status', values: { 'USAR MEU TEXTO': 'text', RESOLVIDA: 'resolved', DESCARTADA: 'dismissed', ABERTA: 'open' },
  id: (g) => g.id, row: knowledgeRow, current: (g) => g.status, input: 'seu_texto', checked: ['primeira_vez', 'agente', 'pergunta', 'situacao'],
  done: (g, row, decision) => decision === 'text' && g.status === 'open' && g.author === 'person' && g.draft_text === String(row.seu_texto ?? '').trim(),
  problem: (g, row, decision) => {
    if (decision !== 'text') return '';
    const n = String(row.seu_texto ?? '').trim().length;
    if (g.agent_removed) return 'Texto não enviado: o agente não existe mais no GPT Maker.';
    return n < KNOW_LIMITS.text_min || n > KNOW_LIMITS.text_max ? `Texto não enviado: "Seu texto" tem ${n} caracteres e precisa ter de ${KNOW_LIMITS.text_min} a ${KNOW_LIMITS.text_max}.` : '';
  },
  notes: { changed: 'A linha mudou depois da sua marcação. Confira a situação e marque o status de novo.', repeated: 'Havia linhas repetidas desta pergunta. Marque o status de novo nesta linha.',
    unknown: 'Status desconhecido: use USAR MEU TEXTO, RESOLVIDA, DESCARTADA ou ABERTA.' },
};
const evaluateKnowledge = (sheetRows, groups) => knCore.sheetDecisions(sheetRows, groups, KNOW_SHEET);

// applied: IDs que knowledge-decide.sql alterou.
function knowledgeWrite(workspaceId, evaluation, groups, applied) {
  const done = new Set((applied || []).map(String)), notes = Object.assign({}, evaluation.notes);
  for (const d of evaluation.decisions) if (!done.has(d.id)) notes[d.id] = 'Status não aplicado: houve uma falha ou a pergunta já foi encerrada. Confira e marque de novo.';
  return knCore.decisionWrite(workspaceId, 'knowledge', evaluation, groups, notes, KNOW_SHEET);
}

const knowledgeFailure = (name, workspaceId, step, item, nowMs) => knCore.tenantFailure(KNOW_WHO(name), workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { KNOW_LIMITS, KNOW_CAUSE, knowledgeQuestion, knowledgeAgentTexts, knowledgeUrl, knowledgePage, knowledgePages, knowledgeSourceTexts, knowledgeGroups, knowledgeUnproved, knowledgeDraft, knowledgeApply,
    knowledgeRequest, knowledgeSituation, knowledgeRow, evaluateKnowledge, knowledgeWrite, knowledgeFailure };
}
