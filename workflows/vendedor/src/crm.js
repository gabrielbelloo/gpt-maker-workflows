// CRM que se atualiza sozinho (automação 16, D-074). Funções puras: testadas em tests/workflows/crm.test.mjs e embutidas em
// GPTM | VENDEDOR | CRM AUTOMATICO | EXTRACAO (mask, actions, sheets, approvals e decisions de core/src antes).
//
// O analista de IA extrai os campos (prompts/crm_extract). Aqui só há regra fixa (Grill R4-Q3):
// - campo editado por uma pessoa nunca é trocado pela IA; no máximo vira sugestão, e só se o cliente disser algo depois;
// - a IA grava com confiança a partir do mínimo do cliente (0,8); abaixo disso, sugestão;
// - o que não aparece na conversa não apaga nada.

const crmMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const crmDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const crmCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

const CRM_LIMITS = { jobs: 50, value: 500 };
const CRM_WHO = { workflow: 'GPTM | VENDEDOR | CRM AUTOMATICO | EXTRACAO', prefix: 'crm', label: 'CRM' };
const MIN_CONFIDENCE = 0.8;
const CRM_FIELDS = { product: 'Produto de interesse', need: 'Necessidade', budget: 'Orçamento', deadline: 'Prazo', objections: 'Objeções', commitments: 'Compromissos' };
const crmJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const crmObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const crmNorm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%$]+/g, ' ').trim();
const crmTime = (v) => { const t = v ? new Date(v).getTime() : NaN; return Number.isNaN(t) ? null : t; };
const crmPercent = (v) => `${Math.round(Number(v) * 100)}%`;

// rules: { intent, crm_extract } da configuração do cliente. Os produtos podem estar só em rules.intent.
function crmRules(rules) {
  const all = crmJson(rules), own = crmObj(all) && crmObj(all.crm_extract) ? all.crm_extract : {}, intent = crmObj(all) && crmObj(all.intent) ? all.intent : {};
  const min = own.min_confidence;
  const list = Array.isArray(own.products) ? own.products : Array.isArray(intent.products) ? intent.products : [];
  return { min_confidence: typeof min === 'number' && min >= 0.5 && min <= 1 ? min : MIN_CONFIDENCE,
    products: list.map((p) => (crmObj(p) ? p.name : p)).filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim()) };
}

// Texto da IA → valor gravado. Data ISO vira data brasileira (a máscara a confundiria com telefone).
function crmValue(field, text, products) {
  const clean = (s) => crmMask(String(s ?? '').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1').replace(/\s+/g, ' ').trim());
  if (field !== 'product') return clean(text).slice(0, CRM_LIMITS.value);
  const names = new Map(products.map((p) => [crmNorm(p), p]));
  return String(text ?? '').split(';').map((s) => names.get(crmNorm(s)) || clean(s)).filter(Boolean).join('; ').slice(0, CRM_LIMITS.value);
}

// Resposta validada do analista → um valor por campo, só com evidência do papel certo. messages: {id: {role, sent_at}}.
function crmExtracted(output, products, messages) {
  const o = crmJson(output), info = crmJson(messages) || {}, out = {};
  if (!crmObj(o) || !Array.isArray(o.fields)) return out;
  for (const x of o.fields) {
    if (!Object.prototype.hasOwnProperty.call(CRM_FIELDS, String(x.field))) continue;
    const evidence = (Array.isArray(x.evidence) ? x.evidence : []).filter((e) => {
      const m = Object.prototype.hasOwnProperty.call(info, String(e.message_id)) ? info[e.message_id] : null;
      return m && (m.role === 'user' || (x.field === 'commitments' && m.role === 'assistant'));
    }).sort((a, b) => (crmTime(info[b.message_id].sent_at) || 0) - (crmTime(info[a.message_id].sent_at) || 0)); // a mais recente primeiro
    const value = crmValue(x.field, x.value, products);
    if (!value || !evidence.length) continue;
    const item = { field: x.field, value, confidence: Number(x.confidence), evidence_message_id: evidence[0].message_id, evidence_quote: evidence[0].quote, said_at: info[evidence[0].message_id].sent_at || null };
    const before = out[x.field];
    if (!before) { out[x.field] = item; continue; }
    if (before.value.split('; ').some((v) => crmNorm(v) === crmNorm(value))) continue;
    // Campo repetido na resposta: junta os valores e fica com a menor confiança.
    const newest = (crmTime(item.said_at) || 0) > (crmTime(before.said_at) || 0) ? item : before;
    out[x.field] = Object.assign({}, newest, { value: `${before.value}; ${value}`.slice(0, CRM_LIMITS.value), confidence: Math.min(before.confidence, item.confidence) });
  }
  return out;
}

// job: linha de crm-jobs.sql ({output, rules, opportunity_id, fields, suggestions, messages}).
// Devolve o que gravar e o que sugerir. Nulo: sem oportunidade aberta (a análise só é marcada como aproveitada).
function crmPlan(job) {
  if (!job.opportunity_id) return null;
  const rules = crmRules(job.rules), found = crmExtracted(job.output, rules.products, job.messages);
  const current = crmJson(job.fields) || {}, suggestions = crmJson(job.suggestions) || [];
  const plan = { opportunity_id: String(job.opportunity_id), writes: [], suggestions: [] };
  for (const item of Object.values(found)) {
    const now = current[item.field] || null, said = crmTime(item.said_at);
    const human = !!now && now.source === 'human' && !now.purged;
    if (now && now.value !== null && now.value !== undefined && crmNorm(now.value) === crmNorm(item.value)) continue;
    // Pessoa editou: só interessa o que o cliente disse depois. IA gravou: não volta para uma informação mais antiga.
    const since = human ? crmTime(now.updated_at) : now && !now.purged ? crmTime(now.said_at) : null;
    if (since !== null && (said === null || (human ? said <= since : said < since))) continue;
    if (!human && item.confidence >= rules.min_confidence) { plan.writes.push(item); continue; }
    const known = suggestions.some((s) => s.field === item.field && (s.status === 'pending' || s.status === 'rejected') && crmNorm(s.value) === crmNorm(item.value));
    if (!known) plan.suggestions.push(item);
  }
  return plan;
}

function crmOrigin(x) {
  if (!x.source) return '';
  if (x.source === 'human') return `${x.value === null ? 'Apagado por' : 'Pessoa:'} ${x.updated_by}, ${crmDate(x.updated_at)}`;
  return `IA, confiança ${crmPercent(x.confidence)}`;
}

// x: item de fields em crm-queue.sql (um campo de uma oportunidade).
function crmRow(x) {
  const s = x.suggestion;
  return { field_id: String(x.id), aberta_em: crmDate(x.opened_at), cliente: crmCore.contactLabel(x.contact), campo: CRM_FIELDS[x.field], valor: x.value || '',
    origem: crmOrigin(x), trecho: x.evidence_quote || '', dito_em: x.said_at ? crmDate(x.said_at) : '', sugestao: s ? s.value : '',
    confianca: s ? crmPercent(s.confidence) : '', trecho_sugestao: s ? s.evidence_quote || '' : '' };
}

const CRM_SHEET = {
  key: 'field_id', mark: 'aberta_em', field: 'decisao', input: 'valor_correto', values: { ACEITAR: 'accept', RECUSAR: 'reject', CORRIGIR: 'correct', APAGAR: 'clear' },
  id: (x) => x.id, row: crmRow,
  // Cada decisão confere o que a pessoa precisava ver para decidir.
  checked: (d) => ['aberta_em', 'cliente', 'campo'].concat(d === 'accept' || d === 'reject' ? ['sugestao'] : d === 'clear' ? ['valor'] : []),
  // Já aplicado numa execução anterior que não conseguiu atualizar a planilha: só limpa a decisão.
  done: (x, r, d) => {
    const human = x.source === 'human', same = (v) => crmNorm(v) !== '' && crmNorm(v) === crmNorm(x.value);
    if (d === 'accept') return !x.suggestion && human && same(r.sugestao);
    if (d === 'reject') return !x.suggestion && String(r.sugestao ?? '').trim() !== '';
    if (d === 'correct') return human && !x.suggestion && String(r.valor_correto ?? '').trim() === x.value;
    return human && x.value === null;
  },
  problem: (x, r, d) => {
    if ((d === 'accept' || d === 'reject') && !x.suggestion) return 'Não há sugestão nesta linha. Para mudar o valor, use CORRIGIR.';
    if (d === 'clear' && !x.value) return 'Não há valor para apagar.';
    if (d !== 'correct') return '';
    const typed = String(r.valor_correto ?? '').trim();
    return !typed ? 'Preencha o Valor correto.' : typed.length > CRM_LIMITS.value ? `Valor correto com mais de ${CRM_LIMITS.value} caracteres.` : '';
  },
  notes: { changed: 'A linha mudou e já foi atualizada. Confira e decida de novo.', repeated: 'Havia linhas repetidas deste campo. Decida de novo nesta linha.',
    unknown: 'Decisão desconhecida: use ACEITAR, RECUSAR, CORRIGIR ou APAGAR.' },
};

// Devolve o resultado de sheetDecisions com as decisões prontas para crm-decide.sql.
function evaluateCrm(sheetRows, fields) {
  const out = crmCore.sheetDecisions(sheetRows, fields, CRM_SHEET);
  const byId = new Map(fields.map((x) => [String(x.id), x]));
  out.decisions = out.decisions.map((d) => {
    const x = byId.get(d.id);
    return Object.assign({}, d, { opportunity_id: String(x.opportunity_id), field: x.field, suggestion_id: x.suggestion ? String(x.suggestion.id) : null, suggestion: x.suggestion ? x.suggestion.value : null });
  });
  return out;
}

// applied: IDs que crm-decide.sql aplicou. A decisão aplicada sai da planilha: a coluna Origem mostra quem decidiu.
function crmWrite(workspaceId, evaluation, fields, applied) {
  const done = new Set((applied || []).map(String)), notes = Object.assign({}, evaluation.notes), clear = [...evaluation.clear];
  for (const d of evaluation.decisions) {
    if (done.has(d.id)) { clear.push(d.id); notes[d.id] = 'Decisão aplicada.'; } else notes[d.id] = 'Decisão não aplicada: confira a linha e tente de novo.';
  }
  return crmCore.decisionWrite(workspaceId, 'crm', Object.assign({}, evaluation, { clear }), fields, notes, CRM_SHEET);
}

const crmFailure = (workspaceId, step, item, nowMs) => crmCore.tenantFailure(CRM_WHO, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { CRM_LIMITS, CRM_WHO, CRM_FIELDS, crmRules, crmExtracted, crmPlan, crmRow, evaluateCrm, crmWrite, crmFailure };
}
