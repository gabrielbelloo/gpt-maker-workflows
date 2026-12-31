// Auditor de agentes (automação 24, D-082). Funções puras: testadas em tests/workflows/auditor.test.mjs e embutidas em
// GPTM | TREINADOR | AUDITOR | ANALISE e RECOMENDACOES (mask, sheets, approvals e decisions de core/src antes).
//
// Só leitura do GPT Maker. Regra fixa acha o que dá para afirmar olhando os campos; a IA (prompts/agent_audit) lê os textos e aponta
// contradições, conflitos, lacunas e repetições. Tudo vira recomendação na planilha: nada é alterado no agente.

const auMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const auDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const auCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure } : require('../../core/src/decisions.js');

const AUDIT_WHO = { workflow: 'GPTM | TREINADOR | AUDITOR | ANALISE', prefix: 'auditor', label: 'AUDITOR' };
const AUDIT_ITEM_CHARS = 1800;       // o analista corta cada mensagem em 2.000
const AUDIT_AI_CHARS = 44000;        // cabe nas 12 partes do analista (D-077), com folga para a moldura do JSON
const AUDIT_MIN_CONFIDENCE = 0.6;
const AUDIT_MAX_AI = 12;
const AUDIT_KINDS = { contradiction: 'Contradição', conflict: 'Conflito entre regras', gap: 'Lacuna', config: 'Problema de configuração', repetition: 'Repetição', improvement: 'Oportunidade de melhoria' };
const AUDIT_PRIORITY = { high: 'Alta', medium: 'Média', low: 'Baixa' };
const AUDIT_STATUS = { applied: 'Aplicada', dismissed: 'Descartada' };
const AUDIT_SOURCES = { WEBSITE: ['site', 'sites'], VIDEO: ['vídeo', 'vídeos'], DOCUMENT: ['documento', 'documentos'] };

const auJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const auObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const auList = (v) => { const x = auJson(v); return Array.isArray(x) ? x : []; };
const auText = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '');
const auNorm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const auLine = (v, max) => { const t = auMask(String(v ?? '').replace(/\s+/g, ' ').trim()); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const auBase = (id) => String(id).replace(/#\d+$/, '');
const auMany = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;

// ---------- leitura da API ----------
const AUDIT_READS = { agent: '', settings: '/settings', intentions: '/intentions', trainings: '/trainings', idle: '/idle-actions' };

// Pedidos ao GPTM | CORE | GPTMAKER | CLIENTE: só GET.
function auditRequests(agent) {
  return Object.entries(AUDIT_READS).map(([key, path]) => Object.assign({ workspace_id: agent.workspace_id, ref: `${agent.agent_id}:${key}`, method: 'GET', path: `/v2/agent/${agent.agent_id}${path}`, return_errors: true },
    ['intentions', 'trainings'].includes(key) ? { paginate: true, max_pages: 20 } : {}));
}

// results: respostas do cliente. Devolve { raw } com os cinco blocos, { removed: true } se o agente não existe mais, ou { failure }.
// Leitura incompleta nunca vira verificação: "sem treinamento" só vale se a lista foi lida inteira.
function auditRead(agent, results) {
  const raw = {};
  for (const key of Object.keys(AUDIT_READS)) {
    const r = (results || []).find((x) => auObj(x) && x.ref === `${agent.agent_id}:${key}` && x.workspace_id === agent.workspace_id);
    if (key === 'agent' && r && r.ok === false && r.status === 404) return { removed: true };
    if (!r || r.ok !== true) return { failure: `leitura de ${key}: ${(r && [r.error_code, r.error].filter(Boolean).join(' ')) || 'sem resultado'}` };
    if (r.truncated === true) return { failure: `leitura de ${key}: lista maior que o limite de leitura` };
    const list = ['intentions', 'trainings'].includes(key);
    if (list ? !Array.isArray(r.data) : !auObj(r.data)) return { failure: `leitura de ${key}: resposta fora do formato conhecido` };
    // Sempre na mesma ordem: a lista vindo em outra não pode parecer mudança no agente, que gastaria um crédito.
    raw[key] = list ? [...new Map(r.data.filter((x) => auObj(x) && typeof x.id === 'string').map((x) => [x.id, x])).values()].sort((x, y) => (x.id < y.id ? -1 : 1)) : r.data;
  }
  if (raw.agent.id !== agent.agent_id) return { failure: 'leitura de agent: resposta de outro agente' };
  return { raw };
}

// ---------- textos do agente ----------
const onOff = (v) => (v === true ? 'ligado' : v === false ? 'desligado' : null);
const AUDIT_GOAL = { SUPPORT: 'Suporte', SALE: 'Vendas', PERSONAL: 'Uso pessoal' };
const AUDIT_TONE = { FORMAL: 'Formal', NORMAL: 'Normal (acompanha o cliente)', RELAXED: 'Descontraído' };
const isWebhook = (i) => i.type === undefined || i.type === null || i.type === 'WEBHOOK'; // INSTRUCTIONS não chama endereço nenhum (observado)
const intentionName = (i) => auLine(auText(i.description) || auText(i.instructions) || 'sem nome', 60);
const trainingLabel = (t) => `Treinamento "${auLine(auText(t.text) || t.documentName || hostOf(t.website || t.video) || 'vazio', 50)}"`;
const labels = { behavior: 'Comportamento', profile: 'Perfil', settings: 'Configurações' };

// Só o servidor: o endereço completo pode ter chave de acesso.
function hostOf(url) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#]+)/i.exec(auText(url));
  return m ? m[1].toLowerCase() : null;
}

// Divide um texto longo entre linhas ou palavras, sem partir um emoji ao meio.
function auditChunks(text) {
  const out = [];
  let rest = text;
  while (rest.length > AUDIT_ITEM_CHARS) {
    const part = rest.slice(0, AUDIT_ITEM_CHARS);
    let at = Math.max(part.lastIndexOf('\n'), part.lastIndexOf('. ') + 1);
    if (at < AUDIT_ITEM_CHARS / 2) at = part.lastIndexOf(' ');
    if (at < AUDIT_ITEM_CHARS / 2) at = /[\uD800-\uDBFF]$/.test(part) ? AUDIT_ITEM_CHARS - 1 : AUDIT_ITEM_CHARS;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return rest ? [...out, rest] : out;
}

const unreadTrainings = (raw) => raw.trainings.filter((t) => Object.prototype.hasOwnProperty.call(AUDIT_SOURCES, String(t.type)));
const unreadText = (list) => Object.entries(AUDIT_SOURCES).map(([k, names]) => [list.filter((t) => t.type === k).length, names]).filter(([n]) => n).map(([n, names]) => auMany(n, names)).join(', ');

// O que a IA vai ler, do menos ao mais importante: se não couber, saem os primeiros treinamentos.
function auditItems(raw) {
  const items = [];
  const add = (id, type, label, text) => auditChunks(text).forEach((t, k) => items.push({ id: k ? `${id}#${k + 1}` : id, type, label, text: t }));
  for (const t of raw.trainings) add(`training:${t.id}`, 'TREINAMENTO', trainingLabel(t), auText(t.text));
  for (const i of raw.intentions.filter((x) => x.active !== false)) {
    const fields = auList(i.fields).filter(auObj).map((f) => [auText(f.name) || auText(f.jsonName), auText(f.description), f.required === true ? 'obrigatório' : ''].filter(Boolean).join(', ')).filter(Boolean);
    add(`intention:${i.id}`, 'INTENCAO', `Intenção "${intentionName(i)}"`, [['Nome', auText(i.description)], ['Quando usar', auText(i.instructions)], ['Depois de executar', auText(i.details)], ['Dados que pede', fields.join('; ')]]
      .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'));
  }
  const s = raw.settings, unread = unreadText(unreadTrainings(raw));
  add('settings', 'CONFIGURACAO', labels.settings, [['Uso de emojis', onOff(s.enabledEmoji)], ['Agendar lembretes', onOff(s.enabledReminder)], ['Transferir para uma pessoa', onOff(s.enabledHumanTransfer)], ['Fontes não lidas nesta auditoria', unread]]
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'));
  const a = raw.agent;
  add('profile', 'PERFIL', labels.profile, [['Empresa ou produto', auText(a.jobName)], ['Descrição', auText(a.jobDescription)], ['Objetivo', AUDIT_GOAL[a.type]], ['Tom', AUDIT_TONE[a.communicationType]]]
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'));
  add('behavior', 'COMPORTAMENTO', labels.behavior, auText(a.behavior));
  return items;
}

function auditCoverage(raw, items) {
  let size = 0, left = 0;
  for (const i of [...items].reverse()) { size += JSON.stringify(i.text).length + 60; if (size > AUDIT_AI_CHARS) left += 1; }
  const unread = unreadTrainings(raw);
  return { trainings: raw.trainings.length, intentions: raw.intentions.length, unread: unread.length, unread_text: unreadText(unread), left_out: left };
}

// ---------- regras fixas ----------
const TRANSFER = /\b(transfir\w*|transfer\w*|encaminh\w*|pass(?:e|ar|a|o)|cham(?:e|ar|a|o))\b[^.!?\n]{0,60}\b(human[oa]s?|atendentes?|pessoas?|equipes?|times?|consultor\w*|vendedor\w*|especialistas?|setor(?:es)?)\b/;
const NEGATED = /\b(nao|nunca|jamais|sem|evite)\b[^.!?\n]{0,40}$/;
const EXPIRES = /\b(?:ate|valid[oa]s?|vigente|vigencia|vence|vencimento|prazo|promocao|oferta)\b[^.!?\n]{0,40}?\b\d{1,2}\/\d{1,2}\/\d{2}/;
const DATES = /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g;
const SCRIPTED = /^\s*(?:quando|se|caso)\b[^.!?\n]{0,80}\b(?:pergunt|question|quiser(?:em)? saber)/;
const TEST_URL = /^(?:localhost|(?:127|10)(?:\.\d+){3}|0\.0\.0\.0|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?$|(?:^|\.)(?:ngrok(?:-free)?\.(?:io|app|dev)|trycloudflare\.com|webhook\.site|loca\.lt)(?::\d+)?$/;

// A frase onde está a posição, no texto original. auNorm muda o tamanho do texto: a busca é linha a linha.
function sentenceWith(text, test) {
  for (const part of text.split(/(?<=[.!?])\s+|\n/)) { const hit = test(auNorm(part), part); if (hit) return { quote: part.trim(), hit }; }
  return null;
}

// today: 'AAAA-MM-DD' em Brasília. Devolve recomendações no formato de audit-apply.sql.
function auditRules(raw, today) {
  const out = [], a = raw.agent, s = raw.settings, behavior = auText(a.behavior), active = raw.intentions.filter((i) => i.active !== false);
  const texts = raw.trainings.filter((t) => auText(t.text)).map((t) => ({ item: `training:${t.id}`, label: trainingLabel(t), text: auText(t.text) }));
  const ev = (item, label, quote) => ({ item, label, quote: auLine(quote, 220) });
  // name: identifica o achado de uma semana para a outra. Os itens citados entram quando cada um é um problema separado.
  const add = (name, kind, priority, finding, recommendation, evidence = []) => out.push({ fingerprint: `rule:${name}`.slice(0, 300), kind, priority, finding, recommendation, evidence: evidence.slice(0, 5) });

  if (!behavior) add('behavior_empty', 'config', 'high', 'O agente não tem comportamento escrito: ele responde sem regras de atendimento.', 'Escreva o comportamento: como atender, o que pode e o que não pode responder e quando chamar uma pessoa.');
  if (!auText(a.jobDescription)) add('profile_empty', 'config', 'medium', 'O perfil não tem a descrição da empresa ou do produto.', 'Preencha a descrição no perfil do agente, com o que a empresa faz e para quem.');
  if (!raw.trainings.length && !active.length) add('no_knowledge', 'gap', 'high', 'O agente não tem nenhum treinamento nem intenção: só sabe o que está no perfil e no comportamento.', 'Cadastre como treinamento as informações que os clientes mais pedem: produtos, preços, prazos e horários.');

  if (s.enabledHumanTransfer === false) {
    const said = [{ item: 'behavior', label: labels.behavior, text: behavior }, ...texts].map((t) => {
      const f = sentenceWith(t.text, (n) => { const m = TRANSFER.exec(n); return m && !NEGATED.test(n.slice(0, m.index)); });
      return f && ev(t.item, t.label, f.quote);
    }).filter(Boolean);
    if (said.length) add('transfer_off', 'conflict', 'high', 'O texto manda passar o cliente para uma pessoa, mas a transferência para humano está desligada: o agente pode prometer e não conseguir cumprir.', 'Ligue a transferência para humano nas configurações do agente, ou tire essa orientação do texto.', said);
    else add('transfer_none', 'improvement', 'low', 'A transferência para humano está desligada: quando o agente não sabe resolver, o cliente fica sem saída.', 'Se há alguém para atender, ligue a transferência e escreva no comportamento quando usar.');
  }
  if (Number.isInteger(s.maxDailyMessages) && s.maxDailyMessagesLimitAction === 'BLOCK') add('limit_block', 'config', 'medium', `Depois de ${s.maxDailyMessages} interações no atendimento, o cliente é bloqueado e fica sem resposta.`, 'Troque a ação do limite para transferir a uma pessoa, ou confirme se o bloqueio é mesmo o que você quer.');
  const finish = auObj(raw.idle.finishAction) ? Number(raw.idle.finishAction.seconds) : NaN;
  const late = auList(raw.idle.actions).filter((x) => auObj(x) && x.type === 'SEND_MESSAGE' && finish > 0 && Number(x.seconds) >= finish);
  if (late.length) add('idle_late', 'config', 'medium', `${late.length === 1 ? 'Uma mensagem' : `${late.length} mensagens`} de inatividade só sairia${late.length === 1 ? '' : 'm'} depois de ${Math.round(Math.min(...late.map((x) => Number(x.seconds))) / 60)} min, mas o atendimento é encerrado com ${Math.round(finish / 60)} min parado.`, 'Aumente o tempo de encerramento ou diminua o tempo da mensagem de inatividade.');

  // Treinamentos com o mesmo texto, e com o mesmo texto e números diferentes (até 3: acima disso é uma lista de variações de produto).
  const groups = (key) => { const m = new Map(); for (const t of texts) { const k = key(t.text); if (k) m.set(k, [...(m.get(k) || []), t]); } return [...m.values()].filter((g) => g.length > 1); };
  const ids = (g) => g.map((t) => t.item.slice(9)).sort().join(',');
  for (const g of groups(auNorm)) add(`training_same:${ids(g)}`, 'repetition', 'low', `O mesmo treinamento está cadastrado ${g.length} vezes.`, 'Deixe só um: quando a informação mudar, os outros ficam para trás e o agente passa a ter duas versões.', g.map((t) => ev(t.item, t.label, t.text)));
  for (const g of groups((t) => (/\d/.test(t) && t.length >= 25 ? auNorm(t).replace(/\d+(?:[.,]\d+)*/g, '#') : ''))) {
    const kinds = [...new Map(g.map((t) => [auNorm(t.text), t])).values()];
    if (kinds.length > 1 && kinds.length <= 3) add(`training_numbers:${ids(kinds)}`, 'contradiction', 'high', 'Há treinamentos com o mesmo texto e números diferentes: o agente pode responder qualquer um deles.', 'Confirme qual número vale hoje e apague o outro. Se os dois valem, escreva em cada um em que caso ele se aplica.', kinds.map((t) => ev(t.item, t.label, t.text)));
  }
  for (const t of [...texts, { item: 'behavior', label: labels.behavior, text: behavior }]) {
    // Numa frase com duas datas ("de … até …"), vale a última.
    const f = sentenceWith(t.text, (n) => {
      const last = EXPIRES.test(n) ? [...n.matchAll(DATES)].map((m) => `${m[3].length === 2 ? '20' : ''}${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`).sort().pop() : null;
      return last && last < today && !Number.isNaN(Date.parse(last)) ? last : null;
    });
    if (f) add(`expired:${t.item}:${f.hit}`, 'config', 'high', `O texto fala de uma condição que terminou em ${f.hit.split('-').reverse().join('/')}: o agente pode oferecer algo que não vale mais.`, 'Atualize a data ou apague a informação vencida.', [ev(t.item, t.label, f.quote)]);
  }
  const scripted = texts.filter((t) => SCRIPTED.test(auNorm(t.text)));
  if (scripted.length) add('training_scripted', 'improvement', 'low', `${auMany(scripted.length, ['treinamento está escrito', 'treinamentos estão escritos'])} como "quando o cliente perguntar…". O GPT Maker recomenda afirmações diretas.`, 'Escreva só a informação. Em vez de "quando perguntarem o preço, diga que é X", escreva "o produto custa X".', scripted.map((t) => ev(t.item, t.label, t.text)));
  const empty = raw.trainings.filter((t) => t.type === 'TEXT' && auText(t.text).length < 15);
  if (empty.length) add('training_short', 'config', 'low', `${auMany(empty.length, ['treinamento está vazio', 'treinamentos estão vazios'])} ou quase sem texto.`, 'Complete o texto ou apague o treinamento.', empty.map((t) => ev(`training:${t.id}`, trainingLabel(t), auText(t.text) || '(vazio)')));
  const still = raw.trainings.filter((t) => t.type === 'WEBSITE' && t.trainingInterval === 'NEVER');
  if (still.length) add('site_never', 'improvement', 'low', `${auMany(still.length, ['site usado como treinamento não é relido', 'sites usados como treinamento não são relidos'])}: se a página mudar, o agente continua com o conteúdo antigo.`, 'Se a página muda, escolha um intervalo de atualização no treinamento.', still.map((t) => ev(`training:${t.id}`, trainingLabel(t), hostOf(t.website) || 'site')));

  for (const i of active) {
    const item = `intention:${i.id}`, label = `Intenção "${intentionName(i)}"`, url = auText(i.url), host = hostOf(url);
    if (isWebhook(i) && !url) add(`intention_url:${i.id}`, 'config', 'high', 'A intenção está ativa, mas não tem o endereço que deveria chamar: o agente não consegue executar a ação.', 'Preencha o endereço (URL) ou desative a intenção.', [ev(item, label, intentionName(i))]);
    else if (url && ((host && TEST_URL.test(host)) || /\/webhook-test\//.test(url))) add(`intention_test:${i.id}`, 'config', 'high', 'A intenção chama um endereço de teste ou temporário, que pode parar de responder a qualquer momento.', 'Troque pelo endereço definitivo do serviço.', [ev(item, label, `Servidor: ${host || 'não identificado'}`)]);
    else if (url && /^http:/i.test(url)) add(`intention_http:${i.id}`, 'config', 'medium', 'A intenção envia dados por um endereço sem criptografia (http).', 'Use o endereço https do mesmo serviço.', [ev(item, label, `Servidor: ${host || 'não identificado'}`)]);
    if (!auText(i.instructions)) add(`intention_when:${i.id}`, 'config', 'medium', 'A intenção não diz quando deve ser usada: o agente pode executar na hora errada, ou nunca.', 'Descreva em que situação o agente deve usar a intenção.', [ev(item, label, intentionName(i))]);
    const blank = auList(i.fields).filter((f) => auObj(f) && f.required === true && !auText(f.description));
    if (blank.length) add(`intention_fields:${i.id}`, 'improvement', 'low', `A intenção pede ${auMany(blank.length, ['dado obrigatório', 'dados obrigatórios'])} sem explicar o que é: o agente pode perguntar errado.`, 'Descreva cada dado obrigatório.', [ev(item, label, blank.map((f) => auText(f.name) || auText(f.jsonName) || 'sem nome').join(', '))]);
  }
  const twins = new Map();
  for (const i of active) { const k = auNorm(i.instructions); if (k) twins.set(k, [...(twins.get(k) || []), i]); }
  for (const g of [...twins.values()].filter((x) => x.length > 1)) add(`intention_same:${g.map((i) => i.id).sort().join(',')}`, 'conflict', 'medium', `${g.length} intenções ativas têm a mesma orientação de uso: o agente não tem como saber qual escolher.`, 'Deixe só uma ativa, ou escreva em cada uma o caso em que ela se aplica.', g.map((i) => ev(`intention:${i.id}`, `Intenção "${intentionName(i)}"`, auText(i.instructions))));
  return out;
}

// Verificação completa de um agente: o que audit-apply.sql grava, ou a falha.
function auditCheck(agent, results, today) {
  const read = auditRead(agent, results), base = { agent_id: agent.agent_id, source: 'rule', read_at: agent.read_at };
  if (read.failure) return { failure: read.failure };
  if (read.removed) return { payload: Object.assign(base, { snapshot: { items: [], coverage: {}, removed: true }, findings: [] }) };
  const items = auditItems(read.raw);
  return { payload: Object.assign(base, { snapshot: { items, coverage: auditCoverage(read.raw, items), removed: false }, findings: auditRules(read.raw, today) }) };
}
const auditToday = (nowMs) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));

// ---------- resposta da IA ----------
const auRefs = (evidence) => [...new Set(auList(evidence).map((e) => String(e.item)))].sort();
const auQuotes = (evidence) => auList(evidence).map((e) => auNorm(e.quote).replace(/…$/, '')).filter(Boolean);
// O mesmo achado escrito de outro jeito: cita os mesmos textos do agente e algum trecho em comum.
function auditSame(a, b) {
  if (auRefs(a).join('\n') !== auRefs(b).join('\n')) return false;
  const y = auQuotes(b);
  return auQuotes(a).some((q) => y.some((z) => q.includes(z) || z.includes(q)));
}

// job: linha de audit-jobs.sql. Devolve o que audit-apply.sql grava.
function auditAi(job) {
  const items = new Map(auList(job.items).map((i) => [i.id, i])), coverage = auJson(job.coverage) || {}, output = auJson(job.output);
  const known = auList(job.known), rules = auList(job.rules), taken = new Set(), findings = [];
  for (const f of auObj(output) ? auList(output.findings) : []) {
    if (findings.length >= AUDIT_MAX_AI) break;
    if (!(Number(f.confidence) >= AUDIT_MIN_CONFIDENCE) || !['contradiction', 'conflict', 'gap', 'repetition', 'improvement'].includes(f.kind)) continue;
    const seen = new Set(), evidence = [];
    for (const e of auList(f.evidence)) {
      const item = items.get(String(e.message_id)), key = `${auBase(e.message_id)}\n${auNorm(e.quote)}`;
      if (!item || seen.has(key)) continue;
      seen.add(key);
      evidence.push({ item: auBase(item.id), label: item.label, quote: auLine(e.quote, 220) });
    }
    if (evidence.length < (['contradiction', 'conflict', 'repetition'].includes(f.kind) ? 2 : 1)) continue; // sem os dois lados não há o que comparar
    // A transferência desligada já foi achada pela regra fixa: seria a mesma recomendação duas vezes.
    if (rules.includes('rule:transfer_off') && evidence.some((e) => e.item === 'settings' && /transferir para uma pessoa/i.test(e.quote))) continue;
    const finding = auLine(f.finding, 500), hidden = f.kind === 'gap' && Number(coverage.unread) > 0;
    const recommendation = [auLine(f.recommendation, 500), hidden ? `Antes, confira se a informação está em: ${coverage.unread_text}. O auditor não lê essas fontes.` : ''].filter(Boolean).join(' ');
    if (!finding || !recommendation) continue;
    const old = known.find((k) => !taken.has(k.fingerprint) && auditSame(k.evidence, evidence));
    let print = old ? old.fingerprint : `ai:${auRefs(evidence).join(',').slice(0, 160)}:${auQuotes(evidence).sort().map((q) => q.slice(0, 50)).join('|')}`.slice(0, 300);
    if (taken.has(print)) continue;
    taken.add(print);
    findings.push({ fingerprint: print, kind: f.kind, priority: hidden ? 'low' : (AUDIT_PRIORITY[f.priority] ? f.priority : 'low'), finding, recommendation, evidence });
  }
  return { agent_id: job.agent_id, source: 'ai', read_at: job.read_at, job_id: Number(job.job_id), run_id: Number(job.run_id), fresh: job.fresh === true && auObj(output), findings };
}

// ---------- planilha ----------
function auditSituation(r) {
  if (r.status === 'gone') return `${r.decided_by ? 'Resolvida: não' : 'Não'} aparece mais desde ${auDate(r.closed_at).slice(0, 10)}`;
  if (r.status === 'open') return r.reopened_at ? 'Voltou a aparecer' : 'Aberta';
  return `${AUDIT_STATUS[r.status]}, por ${r.decided_by}`;
}
function auditRow(r) {
  return { recommendation_id: String(r.id), encontrada_em: auDate(r.first_seen_at), prioridade: AUDIT_PRIORITY[r.priority], agente: r.agent_name || '', tipo: AUDIT_KINDS[r.kind], achado: r.finding,
    trechos: auList(r.evidence).map((e) => `${e.label}: "${e.quote}"`).join('\n'), recomendacao: r.recommendation, origem: r.source === 'ai' ? 'Análise da IA' : 'Regra fixa',
    verificada_em: auDate(r.checked_at), situacao: auditSituation(r) };
}
const AUDIT_AI = { pending: 'Na fila', running: 'Em andamento', failed: 'Falhou: tenta de novo na próxima verificação', skipped: 'Não feita' };
function auditAgentRow(a) {
  const c = a.coverage || {}, out = [];
  if (c.unread_text) out.push(`${c.unread_text}: a API não entrega o conteúdo.`);
  if (c.left_out) out.push(`${auMany(c.left_out, ['texto de treinamento ficou', 'textos de treinamento ficaram'])} fora da análise da IA, por falta de espaço. As regras fixas leram todos.`);
  return { agent_id: a.agent_id, agente: a.name || '', situacao: a.removed ? 'Não existe mais no GPT Maker' : a.active ? 'Ativo' : 'Inativo', verificado_em: auDate(a.checked_at), mudou_em: auDate(a.changed_at),
    abertas: Number(a.open) || 0, altas: Number(a.high) || 0, treinamentos: Number(c.trainings) || 0, intencoes: Number(c.intentions) || 0,
    analise: a.removed ? '' : a.ai === 'done' ? `Feita em ${auDate(a.ai_at)}` : AUDIT_AI[a.ai] || 'Ainda não feita', fora: out.join(' ') };
}

const AUDIT_SHEET = {
  key: 'recommendation_id', mark: 'encontrada_em', field: 'status', values: { APLICADA: 'applied', DESCARTADA: 'dismissed', ABERTA: 'open' },
  id: (r) => r.id, row: auditRow, current: (r) => r.status, done: (r) => r.status === 'gone', checked: ['encontrada_em', 'agente', 'achado', 'situacao'],
  notes: { changed: 'A linha mudou depois da sua marcação: a recomendação voltou a aparecer ou o texto é outro. Confira e marque o status de novo.',
    repeated: 'Havia linhas repetidas desta recomendação. Marque o status de novo nesta linha.', unknown: 'Status desconhecido: use APLICADA, DESCARTADA ou ABERTA.' },
};
const evaluateAudit = (sheetRows, list) => auCore.sheetDecisions(sheetRows, list, AUDIT_SHEET);

// applied: IDs que audit-decide.sql alterou.
function auditWrite(workspaceId, evaluation, list, applied) {
  const done = new Set((applied || []).map(String)), notes = Object.assign({}, evaluation.notes);
  for (const d of evaluation.decisions) if (!done.has(d.id)) notes[d.id] = 'Status não aplicado: houve uma falha ou a recomendação não aparece mais. Confira e marque de novo.';
  return auCore.decisionWrite(workspaceId, 'audit', evaluation, list, notes, AUDIT_SHEET);
}
const auditAgentsWrite = (workspaceId, agents) => ({ workspace_id: workspaceId, tab: 'audit_agents', mode: 'write', delete_duplicates: true, delete_keys: [], rows: agents.map(auditAgentRow) });

const auditFailure = (workspaceId, step, item, nowMs, who = AUDIT_WHO) => auCore.tenantFailure(who, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { AUDIT_WHO, AUDIT_KINDS, AUDIT_ITEM_CHARS, auditRequests, auditRead, auditChunks, auditItems, auditCoverage, auditRules, auditCheck, auditToday, auditSame, auditAi, auditRow, auditAgentRow,
    evaluateAudit, auditWrite, auditAgentsWrite, auditFailure, hostOf };
}
