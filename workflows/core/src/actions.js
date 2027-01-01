// Ações externas: alertas internos, escritas aprovadas e execução (D-009, D-047, D-056).
// Funções puras: testadas em tests/workflows/actions.test.mjs e embutidas nos Code nodes de
// GPTM | CORE | SAIDA | ALERTA e GPTM | CORE | ACAO | EXECUTOR pelo workflows/tools/build.py
// (src/mask.js vem antes).
//
// Regras:
// - O pedido ao serviço (método, caminho, body) é montado aqui, gravado em external_actions e
//   executado exatamente como gravado; o cliente CORE lê o pedido do banco pelo id da ação.
// - Escrita externa não é idempotente: nunca há nova tentativa automática. Resultado incerto
//   (timeout, 5xx, execução interrompida) vira 'uncertain' e uma pessoa confere.

const actionMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('./mask.js').maskPersonalData;

const ACTION_LIMITS = { batch: 5, timeout_ms: 30000 };
const ALERT_PREFIX_SHADOW = '[GPTM | MODO SOMBRA] ';
const ALERT_EXPIRES_MINUTES = 120;
const MAX_ALERT_CHARS = 3000;
const MAX_MESSAGE_CHARS = 4000;
const TRAINING_CHARS = [15, 1000];
const SOURCE = /^[a-z0-9_:.-]{1,60}$/;
const DEDUP_KEY = /^[A-Za-z0-9:._-]{1,100}$/;
const CHANNEL_ID = /^[A-Za-z0-9]{1,64}$/;
const CHAT_ID = /^[A-Za-z0-9_-]{1,128}$/;
// Erros do cliente CORE que acontecem antes de qualquer HTTP: a ação certamente não foi feita.
const PRE_HTTP_ERRORS = ['invalid_input', 'write_not_allowed', 'tenant_not_found', 'tenant_inactive', 'credential_unknown', 'action_not_ready'];
// Respostas do serviço que recusam o pedido: não foi feito.
const REJECTED_ERRORS = ['http_error', 'api_reported_failure', 'api_error'];

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseConfig(config) {
  if (typeof config === 'string') { try { return JSON.parse(config); } catch (e) { return null; } }
  return isObj(config) ? config : null;
}

// Telefone só com dígitos (DDI + número), 10 a 15 dígitos; senão null.
function normalizePhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const digits = String(value).replace(/[\s()+.-]/g, '');
  return /^[0-9]{10,15}$/.test(digits) ? digits : null;
}

// Destinatários de alerta vigentes: em modo sombra, só alerts.shadow_recipients (o usuário); fora dele, alerts.recipients.
function alertRecipients(config) {
  const alerts = isObj(config.alerts) ? config.alerts : {};
  const list = config.shadow_mode === false ? alerts.recipients : alerts.shadow_recipients;
  const phones = (Array.isArray(list) ? list : []).map((r) => normalizePhone(isObj(r) ? r.phone : r)).filter(Boolean);
  return [...new Set(phones)];
}

// Pseudônimo curto do telefone (FNV-1a 32 bits) para a chave de idempotência: a chave aparece em
// planilhas e consultas; o telefone fica só no payload.
function phoneTag(phone) {
  let h = 0x811c9dc5;
  for (const ch of String(phone)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

function refuse(code, message) {
  return { ok: false, error_code: code, error: message, actions: [] };
}

// input: {workspace_id, source, dedup_key, text}. Um pedido de alerta vira uma ação por destinatário,
// com chave alert:<source>:<dedup_key>:<telefone> (o mesmo alerta nunca é mandado duas vezes à mesma pessoa).
function alertActions(input, config) {
  const cfg = parseConfig(config);
  if (!isObj(input)) return refuse('invalid_input', 'pedido de alerta ausente');
  if (typeof input.workspace_id !== 'string' || !CHANNEL_ID.test(input.workspace_id)) return refuse('invalid_input', 'workspace_id inválido');
  if (typeof input.source !== 'string' || !SOURCE.test(input.source)) return refuse('invalid_input', 'source inválido (a-z, 0-9, _:.-, até 60)');
  if (typeof input.dedup_key !== 'string' || !DEDUP_KEY.test(input.dedup_key)) return refuse('invalid_input', 'dedup_key inválida (A-Z, 0-9, :._-, até 100)');
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > MAX_ALERT_CHARS) {
    return refuse('invalid_input', `texto vazio ou acima de ${MAX_ALERT_CHARS} caracteres`);
  }
  if (!cfg) return refuse('config_missing', 'cliente sem configuração ativa');
  const alerts = isObj(cfg.alerts) ? cfg.alerts : {};
  if (alerts.provider !== 'gptmaker') return refuse('provider_not_supported', 'só o provedor gptmaker está implementado (WAHA: alternativa futura)');
  if (typeof alerts.channel_id !== 'string' || !CHANNEL_ID.test(alerts.channel_id)) return refuse('config_invalid', 'alerts.channel_id ausente ou inválido');
  const phones = alertRecipients(cfg);
  if (!phones.length) return refuse('no_recipients', cfg.shadow_mode === false ? 'alerts.recipients vazio' : 'modo sombra sem alerts.shadow_recipients');
  const message = (cfg.shadow_mode === false ? '' : ALERT_PREFIX_SHADOW) + input.text.trim();
  const actions = phones.map((phone) => ({
    workspace_id: input.workspace_id, action_type: 'alert', source: input.source,
    idempotency_key: `alert:${input.source}:${input.dedup_key}:${phoneTag(phone)}`,
    payload: { method: 'POST', path: `/v2/channel/${alerts.channel_id}/start-conversation`, body: { phone, message } },
    summary: actionMask(input.text.trim()).slice(0, 200), requires_approval: false, expires_minutes: ALERT_EXPIRES_MINUTES,
  }));
  return { ok: true, shadow_mode: cfg.shadow_mode !== false, recipients: phones.length, actions };
}

// Mensagem a um chat de cliente: sempre com aprovação (automação 2). input: {workspace_id, source,
// idempotency_key, chat_id, message, summary?, expires_minutes?}. Quem grava a ação põe cancel_if_customer_after quando a
// mensagem perde o sentido se o cliente responder.
function messageAction(input) {
  if (!isObj(input)) return refuse('invalid_input', 'pedido ausente');
  if (typeof input.workspace_id !== 'string' || !CHANNEL_ID.test(input.workspace_id)) return refuse('invalid_input', 'workspace_id inválido');
  if (typeof input.source !== 'string' || !SOURCE.test(input.source)) return refuse('invalid_input', 'source inválido');
  if (typeof input.idempotency_key !== 'string' || !/^[A-Za-z0-9:._-]{1,180}$/.test(input.idempotency_key)) return refuse('invalid_input', 'idempotency_key inválida');
  if (typeof input.chat_id !== 'string' || !CHAT_ID.test(input.chat_id)) return refuse('invalid_input', 'chat_id inválido');
  if (typeof input.message !== 'string' || !input.message.trim() || input.message.length > MAX_MESSAGE_CHARS) {
    return refuse('invalid_input', `mensagem vazia ou acima de ${MAX_MESSAGE_CHARS} caracteres`);
  }
  const expires = Number.isInteger(input.expires_minutes) ? input.expires_minutes : 4320;
  return { ok: true, actions: [{
    workspace_id: input.workspace_id, action_type: 'send_message', source: input.source,
    idempotency_key: `msg:${input.idempotency_key}`,
    payload: { method: 'POST', path: `/v2/chat/${input.chat_id}/send-message`, body: { message: input.message } },
    summary: actionMask(typeof input.summary === 'string' ? input.summary : input.message).slice(0, 200),
    requires_approval: true, expires_minutes: expires,
  }] };
}

// Treinamento de texto novo num agente: sempre com aprovação (automação 9, D-083). input: {workspace_id, source, idempotency_key, agent_id, text,
// summary?}. Só cria: a API não permite conferir depois, pelo ID, o que foi criado, e nada é alterado nem apagado por aqui.
function trainingAction(input) {
  if (!isObj(input)) return refuse('invalid_input', 'pedido ausente');
  if (typeof input.workspace_id !== 'string' || !CHANNEL_ID.test(input.workspace_id)) return refuse('invalid_input', 'workspace_id inválido');
  if (typeof input.source !== 'string' || !SOURCE.test(input.source)) return refuse('invalid_input', 'source inválido');
  if (typeof input.idempotency_key !== 'string' || !/^[A-Za-z0-9:._-]{1,180}$/.test(input.idempotency_key)) return refuse('invalid_input', 'idempotency_key inválida');
  if (typeof input.agent_id !== 'string' || !CHANNEL_ID.test(input.agent_id)) return refuse('invalid_input', 'agent_id inválido');
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (text.length < TRAINING_CHARS[0] || text.length > TRAINING_CHARS[1]) return refuse('invalid_input', `treinamento precisa ter de ${TRAINING_CHARS[0]} a ${TRAINING_CHARS[1]} caracteres`);
  return { ok: true, actions: [{
    workspace_id: input.workspace_id, action_type: 'create_training', source: input.source, idempotency_key: `training:${input.idempotency_key}`,
    payload: { method: 'POST', path: `/v2/agent/${input.agent_id}/trainings`, body: { type: 'TEXT', text } },
    summary: actionMask(typeof input.summary === 'string' ? input.summary : text).slice(0, 200), requires_approval: true, expires_minutes: 43200,
  }] };
}

// Linhas da fila de aprovação (planilha) → decisões para action-decide.sql. Linha sem decisão é ignorada
// em silêncio; linha com decisão mas inválida vai para problems (nunca vira aprovação).
function parseDecisions(rows, workspaceId) {
  const decisions = [];
  const problems = [];
  const seen = new Set();
  const norm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  (Array.isArray(rows) ? rows : []).forEach((row, i) => {
    if (!isObj(row)) return;
    const raw = norm(row.decisao);
    if (!raw) return;
    const where = `linha ${i + 1}`;
    const decision = { APROVAR: 'approve', APROVADO: 'approve', REJEITAR: 'reject', REJEITADO: 'reject' }[raw];
    const id = Number(row.action_id);
    const check = String(row.codigo ?? '').trim().toLowerCase();
    const approver = String(row.responsavel ?? '').trim();
    if (!decision) return problems.push({ where, error: 'decisão desconhecida (use APROVAR ou REJEITAR)' });
    if (!Number.isSafeInteger(id) || id <= 0) return problems.push({ where, error: 'action_id inválido' });
    if (!/^[a-f0-9]{8}$/.test(check)) return problems.push({ where, error: 'código de conferência inválido' });
    if (!approver || approver.length > 100) return problems.push({ where, error: 'responsável obrigatório' });
    if (/^policy:/i.test(approver)) return problems.push({ where, error: 'responsável inválido' });
    if (seen.has(id)) return problems.push({ where, error: 'ação repetida na planilha' });
    seen.add(id);
    decisions.push({ workspace_id: workspaceId, action_id: id, check, decision, approver,
      note: String(row.observacao ?? '').trim().slice(0, 500) });
  });
  return { decisions, problems };
}

// Pedido ao cliente CORE: o id da ação e o token da reivindicação; método, caminho e body vêm do banco.
function executionRequest(action) {
  return { workspace_id: action.workspace_id, action_id: Number(action.action_id), claim_token: String(action.claim_token || ''), return_errors: true,
    ref: `action:${action.action_id}`, timeout_ms: ACTION_LIMITS.timeout_ms };
}

// Conferência antes do envio (D-075): as mensagens mais novas da conversa, lidas na API (página 1 = mais novas).
function customerCheckRequest(action) {
  return { workspace_id: action.workspace_id, method: 'GET', path: `/v2/chat/${encodeURIComponent(String(action.chat_id || ''))}/messages`, paginate: true, page_size: 100, max_pages: 1,
    return_errors: true, ref: `check:${action.action_id}`, timeout_ms: ACTION_LIMITS.timeout_ms };
}

// Devolve {next: 'send' | 'cancel' | 'retry'}. Só envia com a conversa lida de verdade: sem resposta, vazia ou sem data, a ação
// fica reivindicada e volta para a fila quando a trava vence (até 3 vezes; depois falha sem ter enviado).
function customerCheck(action, r) {
  const id = Number(action.action_id), since = new Date(action.cancel_if_customer_after).getTime();
  const retry = (why) => ({ next: 'retry', outcomes: [], problems: [{ action_id: id, workspace_id: action.workspace_id, action_type: action.action_type, outcome: 'not_checked', error: `não foi possível conferir a conversa: ${why}` }] });
  if (Number.isNaN(since)) return retry('limite inválido');
  if (!isObj(r) || r.ok !== true) return retry(isObj(r) && r.error_code ? r.error_code : 'sem resultado do cliente');
  const rows = Array.isArray(r.data) ? r.data.filter(isObj) : [];
  if (!rows.length || rows.some((m) => typeof m.role !== 'string' || !Number.isFinite(Number(m.time)) || Number(m.time) <= 0)) return retry('resposta inesperada');
  // Folga de 1 minuto: a hora da mesma mensagem pode mudar um pouco entre o webhook e a API.
  if (rows.some((m) => m.role === 'user' && Number(m.time) > since + 60000)) return { next: 'cancel', outcomes: [{ action_id: id, outcome: 'cancelled', result: null, error: 'customer_replied' }], problems: [] };
  return { next: 'send', outcomes: [], problems: [] };
}

// Resposta do serviço guardada sem dados pessoais: status e campos simples conhecidos.
function resultSummary(r) {
  const out = { status: r.status ?? null };
  const data = isObj(r.data) ? r.data : {};
  for (const key of ['success', 'messageId', 'id', 'chatId', 'contextId']) {
    if (['string', 'number', 'boolean'].includes(typeof data[key])) out[key] = typeof data[key] === 'string' ? data[key].slice(0, 100) : data[key];
  }
  return out;
}

// Desfecho de uma ação a partir do resultado do cliente CORE (ou de um item de erro do subworkflow).
function executionOutcome(action, r) {
  const id = Number(action.action_id);
  if (!isObj(r) || typeof r.ok !== 'boolean') {
    const msg = isObj(r) && r.error ? String(r.error.message || r.error) : 'sem resultado do cliente';
    return { action_id: id, outcome: 'uncertain', result: null, error: actionMask(`subworkflow: ${msg}`).slice(0, 300) };
  }
  if (r.ok) return { action_id: id, outcome: 'executed', result: resultSummary(r), error: null };
  const err = actionMask(`${r.error_code}: ${r.error || ''}`).slice(0, 300);
  // 429: o serviço recusou por limite, a ação não foi feita.
  if (PRE_HTTP_ERRORS.includes(r.error_code) || REJECTED_ERRORS.includes(r.error_code) || r.status === 429) {
    return { action_id: id, outcome: 'failed', result: { status: r.status ?? null }, error: err };
  }
  return { action_id: id, outcome: 'uncertain', result: { status: r.status ?? null }, error: err };
}

// Falhas e incertezas → eventos no formato do GPTM | CORE | ERROS | TRATAMENTO.
function actionFailureEvents(problems) {
  let list = problems;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch (e) { list = []; } }
  return (Array.isArray(list) ? list : []).map((p) => ({
    workspace_id: p.workspace_id || null, workflow: { name: 'GPTM | CORE | ACAO | EXECUTOR' },
    execution: { id: `action:${p.action_id}`, lastNodeExecuted: 'Executar acao',
      error: { message: actionMask(`ACAO ${p.outcome === 'not_checked' ? 'transient' : 'permanent'} ${p.outcome} ${p.action_type} ${p.action_id}: ${p.error || ''}`).slice(0, 500) } },
  }));
}

if (typeof module !== 'undefined') {
  module.exports = { ACTION_LIMITS, ALERT_PREFIX_SHADOW, normalizePhone, phoneTag, alertRecipients, alertActions, messageAction, trainingAction,
    parseDecisions, executionRequest, customerCheckRequest, customerCheck, executionOutcome, actionFailureEvents };
}
