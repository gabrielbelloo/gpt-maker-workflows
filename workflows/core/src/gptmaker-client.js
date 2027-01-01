// Lógica do subworkflow GPTM | CORE | GPTMAKER | CLIENTE.
// Funções puras: testadas em tests/workflows/gptmaker-client.test.mjs e embutidas
// nos Code nodes pelo workflows/tools/build.py (src/mask.js vem antes).
//
// Leitura (GET) e dois tipos de escrita, sempre sem nova tentativa automática:
// - conversa com um agente cadastrado como analista (role 'analyst') do próprio workspace,
//   com contextId "gptm-analyst-" (D-053): pedir a análise ou guardar antes uma parte do texto (D-077);
// - ação externa gravada em external_actions (D-047, D-056): quem chama manda action_id e o
//   claim_token da reivindicação; a consulta ao cadastro marca a ação 'sending' de forma
//   atômica (só uma chamada vence) e devolve método, caminho e body gravados. Tipos aceitos:
//   alerta pelo canal de alertas do cliente a um destinatário do modo vigente (sombra ou
//   não); mensagem com aprovação humana a um chat do próprio workspace; treinamento de texto com aprovação
//   humana num agente analisado do próprio workspace (D-083).

const clientMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('./mask.js').maskPersonalData;

// Ordem = saídas do node "Escolher credencial" (teste confere o modelo do workflow).
const KNOWN_CREDENTIALS = ['sandbox'];
const METHODS = ['GET', 'POST'];
const ANALYST_CONVERSATION = /^\/v2\/agent\/([A-Za-z0-9]{1,64})\/(conversation|add-message)$/;
const ANALYST_CONTEXT = /^gptm-analyst-[a-f0-9]{20}$/;
const CONVERSATION_KEYS = { conversation: ['contextId', 'prompt', 'chatName'], 'add-message': ['contextId', 'prompt', 'role'] };
const MAX_PROMPT_CHARS = 4196;       // acima disso o GPT Maker corta o fim sem avisar (D-077): melhor recusar
const SHADOW_PREFIX = '[GPTM | MODO SOMBRA] ';
const ALERT_PATH = /^\/v2\/channel\/([A-Za-z0-9]{1,64})\/start-conversation$/;
const MESSAGE_PATH = /^\/v2\/chat\/[A-Za-z0-9_-]{1,128}\/send-message$/;
const TRAINING_PATH = /^\/v2\/agent\/[A-Za-z0-9]{1,64}\/trainings$/;
const MAX_TRAINING_CHARS = 1000;
const MAX_ATTEMPTS = 3;

function fail(state, errorClass, code, message, status) {
  return Object.assign(state, {
    next: 'finish', ok: false, error_class: errorClass, error_code: code,
    error: clientMask(String(message || '')).slice(0, 300), status: status ?? null,
  });
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Só a mensagem conhecida da API, nunca o corpo inteiro (pode ter dados pessoais).
function apiMessage(body) {
  if (typeof body === 'string') return body.slice(0, 200);
  if (isPlainObject(body)) {
    for (const key of ['error', 'message']) if (typeof body[key] === 'string') return body[key].slice(0, 200);
  }
  return 'sem mensagem';
}

// input: dados recebidos pelo subworkflow; tenantRows: linhas da consulta ao cadastro.
function prepare(input, tenantRows) {
  const state = {
    workspace_id: input.workspace_id ?? null, ok: null, results: [], pages_read: 0,
    attempt: 1, truncated: false, return_errors: input.return_errors === true,
    // Referência devolvida no resultado para quem chama casar pedido e resposta (nunca pela posição).
    ref: typeof input.ref === 'string' ? input.ref.slice(0, 200) : null,
  };
  if (typeof input.workspace_id !== 'string' || !input.workspace_id) {
    return fail(state, 'permanent', 'invalid_input', 'workspace_id ausente');
  }
  const rows = (tenantRows || []).filter((r) => r && r.status !== undefined);
  if (rows.length !== 1) return fail(state, 'permanent', 'tenant_not_found', 'cliente não cadastrado');
  if (rows[0].status !== 'active') return fail(state, 'permanent', 'tenant_inactive', `cliente ${rows[0].status}`);
  const credentialKey = rows[0].credential_key;
  if (!KNOWN_CREDENTIALS.includes(credentialKey)) {
    return fail(state, 'permanent', 'credential_unknown', 'chave de credencial ausente ou desconhecida');
  }
  if (input.action_id !== undefined && input.action_id !== null) {
    const action = actionWrite(state, input, rows[0]);
    if (action.error) return fail(state, 'permanent', action.code, action.error);
    Object.assign(state, {
      next: 'request', credential_key: credentialKey, credential_index: KNOWN_CREDENTIALS.indexOf(credentialKey),
      paginate: false, page: 1, max_pages: 1, stop_when: null, max_empty_pages: 1, empty_streak: 0, stopped_early: false,
      action_id: action.id,
      request: { method: 'POST', path: action.path, query: {}, body: action.body, page_size: 100, timeout_ms: action.timeout_ms },
    });
    state.request.query_effective = {};
    return state;
  }
  const method = String(input.method || 'GET').toUpperCase();
  if (!METHODS.includes(method)) return fail(state, 'permanent', 'invalid_input', 'método não permitido (só GET e conversa do analista)');
  const path = input.path;
  if (typeof path !== 'string' || !/^\/v2\/[A-Za-z0-9_\-\/.]*$/.test(path) || path.includes('..') || path.includes('//')) {
    return fail(state, 'permanent', 'invalid_input', 'caminho inválido (precisa começar com /v2/)');
  }
  const query = input.query ?? {};
  if (!isPlainObject(query) || Object.values(query).some((v) => v !== null && typeof v === 'object')) {
    return fail(state, 'permanent', 'invalid_input', 'query precisa ser objeto de valores simples');
  }
  let body = null;
  if (method === 'GET' && input.body !== undefined && input.body !== null) {
    return fail(state, 'permanent', 'invalid_input', 'body não é aceito em GET');
  }
  if (method === 'POST') {
    const m = ANALYST_CONVERSATION.exec(path);
    if (!m) return fail(state, 'permanent', 'write_not_allowed', 'escrita não permitida (só conversa com agente analista)');
    let analysts = rows[0].analyst_agents;
    if (typeof analysts === 'string') { try { analysts = JSON.parse(analysts); } catch (e) { analysts = []; } }
    if (!Array.isArray(analysts) || !analysts.includes(m[1])) {
      return fail(state, 'permanent', 'write_not_allowed', 'agente não cadastrado como analista neste workspace');
    }
    body = input.body;
    if (!isPlainObject(body) || Object.keys(body).some((k) => !CONVERSATION_KEYS[m[2]].includes(k))) {
      return fail(state, 'permanent', 'invalid_input', `body da conversa aceita só ${CONVERSATION_KEYS[m[2]].join(', ')}`);
    }
    if (typeof body.contextId !== 'string' || !ANALYST_CONTEXT.test(body.contextId)) {
      return fail(state, 'permanent', 'invalid_input', 'contextId precisa ser "gptm-analyst-" + 20 hex');
    }
    if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > MAX_PROMPT_CHARS) {
      return fail(state, 'permanent', 'invalid_input', `prompt vazio ou acima de ${MAX_PROMPT_CHARS} caracteres`);
    }
    if (m[2] === 'add-message' && body.role !== 'user') return fail(state, 'permanent', 'invalid_input', 'parte da conversa precisa de role user');
    if (body.chatName !== undefined && (typeof body.chatName !== 'string' || body.chatName.length > 60)) {
      return fail(state, 'permanent', 'invalid_input', 'chatName inválido');
    }
    if (input.paginate === true || Object.keys(query).length) {
      return fail(state, 'permanent', 'invalid_input', 'conversa não aceita query nem paginação');
    }
  }
  const paginate = input.paginate === true;
  if (paginate && ('page' in query || 'pageSize' in query)) {
    return fail(state, 'permanent', 'invalid_input', 'com paginate, page e pageSize são controlados pelo cliente');
  }
  const int = (v, def, min, max) => {
    if (v === undefined || v === null) return def;
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
  };
  const stopWhen = input.stop_when ?? null;
  if (stopWhen !== null && (!paginate || !isPlainObject(stopWhen) || typeof stopWhen.field !== 'string'
      || !/^[A-Za-z0-9_]+$/.test(stopWhen.field) || typeof stopWhen.at_or_below !== 'number')) {
    return fail(state, 'permanent', 'invalid_input', 'stop_when precisa de paginate e {field, at_or_below número}');
  }
  const pageSize = int(input.page_size, 100, 1, 100);
  const maxPages = int(input.max_pages, 50, 1, 1000);
  const timeoutMs = int(input.timeout_ms, 30000, 1000, 120000);
  const maxEmptyPages = int(input.max_empty_pages, 1, 1, 5);
  if ([pageSize, maxPages, timeoutMs, maxEmptyPages].some(Number.isNaN)) {
    return fail(state, 'permanent', 'invalid_input', 'page_size, max_pages, max_empty_pages ou timeout_ms fora do intervalo');
  }
  Object.assign(state, {
    next: 'request', credential_key: credentialKey, credential_index: KNOWN_CREDENTIALS.indexOf(credentialKey),
    paginate, page: 1, max_pages: maxPages, stop_when: stopWhen, max_empty_pages: maxEmptyPages, empty_streak: 0, stopped_early: false,
    request: { method, path, query, body, page_size: pageSize, timeout_ms: timeoutMs },
  });
  state.request.query_effective = effectiveQuery(state);
  return state;
}

function parseJson(v, fallback) {
  if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return fallback; } }
  return v ?? fallback;
}

function phoneDigits(v) {
  const d = String(isPlainObject(v) ? v.phone : v ?? '').replace(/[\s()+.-]/g, '');
  return /^[0-9]{10,15}$/.test(d) ? d : null;
}

// Escrita por ação gravada. Devolve {id, path, body, timeout_ms} ou {code, error}.
function actionWrite(state, input, row) {
  for (const key of ['method', 'path', 'body', 'query', 'paginate']) {
    if (input[key] !== undefined && input[key] !== null) return { code: 'invalid_input', error: `com action_id, ${key} vem do banco e não pode ser enviado` };
  }
  const id = Number(input.action_id);
  if (!Number.isSafeInteger(id) || id <= 0) return { code: 'invalid_input', error: 'action_id inválido' };
  if (typeof input.claim_token !== 'string' || !input.claim_token) return { code: 'invalid_input', error: 'claim_token ausente' };
  const action = parseJson(row.action, null);
  if (!isPlainObject(action) || action.won !== true || Number(action.id) !== id) {
    return { code: 'action_not_ready', error: 'ação não reivindicada por esta chamada (inexistente, outro workspace, já enviada, vencida ou token diferente)' };
  }
  const payload = parseJson(action.payload, null);
  if (!isPlainObject(payload) || payload.method !== 'POST' || typeof payload.path !== 'string' || !isPlainObject(payload.body)) {
    return { code: 'invalid_input', error: 'pedido gravado inválido' };
  }
  const body = payload.body;
  const keys = Object.keys(body);
  const timeoutMs = Number.isInteger(input.timeout_ms) && input.timeout_ms >= 1000 && input.timeout_ms <= 120000 ? input.timeout_ms : 30000;
  if (action.action_type === 'alert') {
    const m = ALERT_PATH.exec(payload.path);
    const alerts = parseJson(row.alerts_config, {}) || {};
    if (!m || !isPlainObject(alerts) || m[1] !== alerts.channel_id) return { code: 'write_not_allowed', error: 'alerta só pelo canal de alertas do cliente' };
    if (keys.some((k) => !['phone', 'message'].includes(k)) || typeof body.message !== 'string' || !body.message.trim() || body.message.length > 4000) {
      return { code: 'invalid_input', error: 'alerta aceita só phone e message (até 4000)' };
    }
    // Modo vigente na hora do envio (não o da criação): sombra só para shadow_recipients e com o prefixo.
    const shadow = parseJson(row.shadow_mode, null) !== false;
    const list = shadow ? alerts.shadow_recipients : alerts.recipients;
    const allowed = (Array.isArray(list) ? list : []).map(phoneDigits).filter(Boolean);
    if (!phoneDigits(body.phone) || phoneDigits(body.phone) !== body.phone || !allowed.includes(body.phone)) {
      return { code: 'write_not_allowed', error: `destinatário fora da lista de alertas do modo ${shadow ? 'sombra' : 'normal'}` };
    }
    if (shadow && !body.message.startsWith(SHADOW_PREFIX)) return { code: 'write_not_allowed', error: 'alerta em modo sombra sem o prefixo' };
    return { id, path: payload.path, body, timeout_ms: timeoutMs };
  }
  if (action.action_type === 'send_message') {
    if (!MESSAGE_PATH.test(payload.path)) return { code: 'write_not_allowed', error: 'caminho de mensagem inválido' };
    if (action.requires_approval !== true || action.human_approved !== true) return { code: 'write_not_allowed', error: 'mensagem sem aprovação humana' };
    if (action.chat_known !== true) return { code: 'write_not_allowed', error: 'chat não pertence a este workspace' };
    if (keys.some((k) => k !== 'message') || typeof body.message !== 'string' || !body.message.trim() || body.message.length > 4000) {
      return { code: 'invalid_input', error: 'mensagem aceita só message (até 4000)' };
    }
    return { id, path: payload.path, body, timeout_ms: timeoutMs };
  }
  if (action.action_type === 'create_training') {
    if (!TRAINING_PATH.test(payload.path)) return { code: 'write_not_allowed', error: 'caminho de treinamento inválido' };
    if (action.requires_approval !== true || action.human_approved !== true) return { code: 'write_not_allowed', error: 'treinamento sem aprovação humana' };
    if (action.agent_known !== true) return { code: 'write_not_allowed', error: 'agente não cadastrado para análise neste workspace' };
    if (keys.some((k) => !['type', 'text'].includes(k)) || body.type !== 'TEXT' || typeof body.text !== 'string' || !body.text.trim() || body.text.length > MAX_TRAINING_CHARS) {
      return { code: 'invalid_input', error: `treinamento aceita só type TEXT e text (até ${MAX_TRAINING_CHARS})` };
    }
    return { id, path: payload.path, body, timeout_ms: timeoutMs };
  }
  return { code: 'write_not_allowed', error: `tipo de ação ${String(action.action_type).slice(0, 30)} ainda não suportado pelo cliente` };
}

function effectiveQuery(state) {
  return state.paginate
    ? Object.assign({}, state.request.query, { page: state.page, pageSize: state.request.page_size })
    : state.request.query;
}

function envelopeOf(body) {
  if (Array.isArray(body)) return { envelope: 'list', items: body };
  if (isPlainObject(body) && Array.isArray(body.data)) {
    return { envelope: 'pages' in body ? 'paged' : 'data', items: body.data };
  }
  return { envelope: 'object', items: null };
}

// response: saída do HTTP Request com resposta completa ({statusCode, body}) ou {error} em falha de rede.
function evaluate(previous, response) {
  const state = Object.assign({}, previous, { request: Object.assign({}, previous.request) });
  const status = response && typeof response.statusCode === 'number' ? response.statusCode : null;
  state.status = status;
  let transientReason = null;

  if (status === null) {
    const e = (response && response.error) || {};
    transientReason = [e.code, e.message].filter((x) => typeof x === 'string').join(' ').slice(0, 200) || 'sem resposta';
  } else if (status === 429 || status >= 500) {
    transientReason = `HTTP ${status}: ${apiMessage(response.body)}`;
  } else if (status < 200 || status >= 300) {
    return fail(state, 'permanent', 'http_error', `HTTP ${status}: ${apiMessage(response.body)}`, status);
  } else {
    const body = response.body;
    if (isPlainObject(body) && body.success === false) {
      return fail(state, 'permanent', 'api_reported_failure', apiMessage(body), status);
    }
    if (isPlainObject(body) && Object.keys(body).length === 1 && typeof body.error === 'string') {
      return fail(state, 'permanent', 'api_error', body.error, status);
    }
    const { envelope, items } = envelopeOf(body);
    state.envelope = envelope;
    if (!state.paginate) {
      return Object.assign(state, { next: 'finish', ok: true, data: body, results: undefined });
    }
    if (items === null) return fail(state, 'permanent', 'unexpected_shape', 'resposta sem lista na paginação', status);
    state.results = state.results.concat(items);
    state.pages_read += 1;
    // Páginas vazias: fim da lista, salvo quando a API pula páginas (mensagens: max_empty_pages > 1).
    state.empty_streak = items.length === 0 ? state.empty_streak + 1 : 0;
    if (state.empty_streak >= state.max_empty_pages) return Object.assign(state, { next: 'finish', ok: true, ended_by: 'empty_pages' });
    // Parada antecipada em listas ordenadas de forma decrescente (ex.: até a marca d'água).
    const sw = state.stop_when;
    if (sw && items.some((it) => isPlainObject(it) && typeof it[sw.field] === 'number' && it[sw.field] <= sw.at_or_below)) {
      return Object.assign(state, { next: 'finish', ok: true, stopped_early: true, ended_by: 'stop_when' });
    }
    if (state.pages_read >= state.max_pages) return Object.assign(state, { next: 'finish', ok: true, truncated: true, ended_by: 'max_pages' });
    state.page += 1;
    state.attempt = 1;
    state.request.query_effective = effectiveQuery(state);
    return Object.assign(state, { next: 'request' });
  }

  // Falha transitória: nova tentativa só em leitura, com espera exponencial (2 s, 4 s).
  if (state.request.method === 'GET' && state.attempt < MAX_ATTEMPTS) {
    state.wait_seconds = 2 ** state.attempt;
    state.attempt += 1;
    return Object.assign(state, { next: 'retry', last_error: clientMask(transientReason).slice(0, 300) });
  }
  return fail(state, 'transient', 'transient_exhausted', transientReason, status);
}

// Resultado devolvido a quem chamou o subworkflow.
function result(state) {
  const out = {
    ok: state.ok === true, workspace_id: state.workspace_id, ref: state.ref ?? null, status: state.status ?? null,
    attempts: state.attempt, envelope: state.envelope ?? null,
  };
  if (state.action_id !== undefined) out.action_id = state.action_id;
  if (out.ok) {
    if (state.paginate) {
      Object.assign(out, { data: state.results, count: state.results.length, pages_read: state.pages_read, truncated: state.truncated,
        stopped_early: state.stopped_early, ended_by: state.ended_by || null });
    }
    else out.data = state.data;
  } else {
    Object.assign(out, { error_class: state.error_class, error_code: state.error_code, error: state.error });
  }
  return out;
}

// Mensagem lançada quando quem chamou não pediu return_errors; o ws= permite ao
// tratamento de erros associar a falha ao cliente.
function errorMessage(r) {
  const ws = typeof r.workspace_id === 'string' && /^[A-Za-z0-9]{1,64}$/.test(r.workspace_id) ? ` ws=${r.workspace_id}` : '';
  return `GPTMAKER_API ${r.error_class} ${r.error_code} ${r.status ?? '-'}${ws}: ${r.error}`;
}

if (typeof module !== 'undefined') module.exports = { prepare, evaluate, result, errorMessage, KNOWN_CREDENTIALS };
