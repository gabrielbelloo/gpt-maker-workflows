// Lógica de GPTM | CORE | INGESTAO | WEBHOOK e GPTM | CORE | INGESTAO | NORMALIZACAO.
// Funções puras: testadas em tests/workflows/webhook.test.mjs e embutidas nos Code nodes.
//
// Contrato dos webhooks do GPT Maker: chaves de evento documentadas; campos confirmados por amostras reais do
// canal Z_API (2026-12-22, docs/project/WEBHOOK_CATALOG.md); anexos e outros canais ainda são hipótese.
// Por isso a ingestão só exige o mínimo (cliente pelo segredo, agente do cliente) e guarda o bruto;
// a normalização é tolerante e marca como falha o que não entende, para reprocessar depois.

const WEBHOOK_EVENTS = ['onNewMessage', 'onLackKnowLedge', 'onTransfer', 'onFirstInteraction', 'onStartInteraction', 'onFinishInteraction'];
const INTERACTION_EVENTS = ['onFirstInteraction', 'onStartInteraction', 'onTransfer', 'onFinishInteraction'];
const SECRET_FORMAT = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_PAYLOAD_CHARS = 512 * 1024;
// Cabeçalhos com valor guardado (lista permitida); dos demais só o nome, para estudar o contrato.
const KEPT_HEADER_VALUES = ['content-type', 'content-length', 'user-agent', 'x-request-id'];
// Datas aceitas: 2000-01-01 a 2100-01-01 (fora disso é erro de formato, não dado).
const MIN_MS = 946684800000;
const MAX_MS = 4102444800000;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

// Remove NUL e troca surrogate solto por U+FFFD em todo texto (chaves e valores): o jsonb do Postgres
// rejeita os dois e um único caractere desses impediria gravar o evento.
function deepClean(v, depth = 0) {
  if (typeof v === 'string') return v.replace(/\u0000/g, '').replace(LONE_SURROGATE, '\uFFFD');
  if (depth > 50 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => deepClean(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[deepClean(k)] = deepClean(x, depth + 1);
  return out;
}

function str(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.replace(/\u0000/g, '').trim();
  return s === '' ? null : s;
}

// Datas: epoch ms (como na API), epoch s ou texto ISO. Formato real é hipótese.
function toIso(v) {
  if (v === null || v === undefined || v === '') return null;
  let ms = null;
  if (typeof v === 'number' || /^\d+$/.test(String(v))) {
    const n = Number(v);
    ms = n < 1e11 ? n * 1000 : n;
  } else if (typeof v === 'string') {
    ms = Date.parse(v);
  }
  if (!Number.isFinite(ms) || ms < MIN_MS || ms > MAX_MS) return null;
  return new Date(ms).toISOString();
}

// Cabeçalhos guardados para estudar o contrato (sem valores sensíveis).
function safeHeaders(headers) {
  const out = { values: {}, names: [] };
  if (!headers || typeof headers !== 'object') return out;
  for (const [k, v] of Object.entries(headers).slice(0, 100)) {
    const key = String(k).toLowerCase().slice(0, 80);
    if (KEPT_HEADER_VALUES.includes(key)) out.values[key] = deepClean(String(v)).slice(0, 200);
    else out.names.push(deepClean(key));
  }
  out.names.sort();
  return out;
}

// Agente do evento: agentId (atendimentos) ou assistantId (mensagens, falta de conhecimento).
function agentOf(body) {
  return str(body && body.agentId) || str(body && body.assistantId);
}

// Chave de deduplicação pelo ID nativo; sem ID (onTransfer, onLackKnowLedge), o SQL usa o hash do corpo dentro de uma
// janela de tempo (null aqui): esses eventos não trazem data, e dois legítimos do mesmo cliente têm corpo idêntico.
function nativeKey(event, body) {
  if (event === 'onNewMessage') {
    const id = str(body.messageId);
    return id ? `msg:${id}` : null;
  }
  if (['onFirstInteraction', 'onStartInteraction', 'onFinishInteraction'].includes(event)) {
    const id = str(body.interactionId);
    return id ? `${event}:${id}` : null;
  }
  return null;
}

// Entrada da ingestão: { secret, event, body, headers } (webhook ou teste).
// Devolve { ok: true, ... } para gravar, ou { ok: false, http, reason } para recusar sem gravar.
// Agente fora do cadastro é decidido no SQL (precisa do cliente resolvido).
function prepareInbound(input) {
  const secret = typeof input.secret === 'string' ? input.secret : '';
  const event = typeof input.event === 'string' ? input.event : '';
  if (!SECRET_FORMAT.test(secret)) return { ok: false, http: 404, reason: 'invalid_secret' };
  if (!WEBHOOK_EVENTS.includes(event)) return { ok: false, http: 404, reason: 'unknown_event' };
  const body = deepClean(input.body);
  const out = { ok: true, secret, event, headers: JSON.stringify(safeHeaders(input.headers)) };
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Object.assign(out, { contract_error: 'body_not_object', payload: JSON.stringify({ _raw: String(body ?? '').slice(0, 2000) }),
      agent_id: null, native_key: null, workspace_hint: null });
  }
  const payload = JSON.stringify(body);
  if (payload.length > MAX_PAYLOAD_CHARS) {
    return Object.assign(out, { contract_error: 'payload_too_large', payload: JSON.stringify({ _truncated: true, _chars: payload.length }),
      agent_id: agentOf(body), native_key: null, workspace_hint: str(body.workspaceId) });
  }
  const agent = agentOf(body);
  return Object.assign(out, {
    contract_error: agent ? null : 'agent_missing',
    payload, agent_id: agent, native_key: nativeKey(event, body), workspace_hint: str(body.workspaceId),
  });
}

// Resposta HTTP a partir do resultado do SQL de registro.
// 200 para aceito ou repetido; 404 sem cliente (não revela se o segredo existe); 403 agente/workspace de outro cliente; 400 contrato.
function inboundResponse(prep, row) {
  if (!prep.ok) return { http: prep.http, body: { ok: false } };
  if (!row || !row.workspace_id) return { http: 404, body: { ok: false } };
  if (row.status === 'rejected') {
    const http = ['agent_not_registered', 'workspace_mismatch'].includes(row.error) ? 403 : 400;
    return { http, body: { ok: false, error: row.error } };
  }
  return { http: 200, body: { ok: true, duplicate: row.duplicate === true } };
}

function mediaOf(b) {
  const media = {};
  for (const k of ['images', 'audios', 'videos', 'documents']) {
    const v = b[k];
    if (Array.isArray(v) && v.length) media[k] = v.slice(0, 20).map((x) => (typeof x === 'string' ? x.slice(0, 1000) : x));
    else if (typeof v === 'string' && v.trim()) media[k] = [v.trim().slice(0, 1000)];
  }
  return Object.keys(media).length ? media : null;
}

const ROLE_MAP = { user: 'user', assistant: 'assistant', human: 'human', agent: 'assistant', contact: 'user' };

// Mensagem interna do agente, que a API de mensagens não lista (amostras reais de 2026-12-22): resultado de ferramenta
// (role tool) e a chamada dela (assistant sem texto nem anexo). Não é conversa; fica só no evento bruto.
function isInternalMessage(b) {
  const role = (str(b.role) || '').toLowerCase();
  return role === 'tool' || (role === 'assistant' && !str(b.message) && mediaOf(b) === null);
}

// Campos de atendimento sem identificação de contato (nome, telefone, e-mail, conta do atendente ficam só no bruto).
// summary/observation são texto livre (como messages.text): sujeitos à retenção de 12 meses.
const DETAIL_FIELDS = ['protocol', 'channel', 'summary', 'observation', 'category', 'categorizedBy', 'humanParticipated',
  'humanId', 'startAt', 'transferAt', 'agentTransferAt', 'finishAt'];

// events: linhas reivindicadas de inbound_events (id, workspace_id, event_type, payload, received_at).
// Devolve o que gravar e quais eventos falharam por contrato.
function normalizeEvents(events) {
  const out = { messages: [], interaction_events: [], interactions: [], processed: [], failed: [] };
  for (const e of events || []) {
    const b = e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload) ? deepClean(e.payload) : null;
    const fail = (error) => out.failed.push({ id: e.id, error });
    if (!b) { fail('payload_not_object'); continue; }
    const receivedAt = toIso(e.received_at) || new Date().toISOString();
    const agent = agentOf(b);
    const context = str(b.contextId);
    if (e.event_type === 'onNewMessage') {
      const id = str(b.messageId);
      if (!id) { fail('message_id_missing'); continue; }
      if (!context) { fail('context_id_missing'); continue; }
      if (isInternalMessage(b)) { out.processed.push({ id: e.id }); continue; }
      const role = str(b.role);
      out.messages.push({
        event_id: e.id, workspace_id: e.workspace_id, message_id: id, context_id: context, agent_id: agent,
        role: role ? (ROLE_MAP[role.toLowerCase()] || role.toLowerCase()) : null,
        text: typeof b.message === 'string' ? b.message : null,
        media: mediaOf(b), sent_at: toIso(b.date) || receivedAt,
        from_ad: typeof b.fromAd === 'boolean' ? b.fromAd : (b.fromAd === 'true' ? true : (b.fromAd === 'false' ? false : null)),
        referral: b.referral && typeof b.referral === 'object' ? b.referral : null,
      });
    } else if (INTERACTION_EVENTS.includes(e.event_type)) {
      const interaction = str(b.interactionId);
      if (!interaction && e.event_type !== 'onTransfer') { fail('interaction_id_missing'); continue; }
      const details = {};
      for (const k of DETAIL_FIELDS) if (b[k] !== undefined && b[k] !== null && b[k] !== '') details[k] = b[k];
      const occurred = e.event_type === 'onFinishInteraction' ? toIso(b.finishAt)
        : e.event_type === 'onTransfer' ? toIso(b.transferAt)
        : toIso(b.startAt);
      out.interaction_events.push({
        event_id: e.id, workspace_id: e.workspace_id, event_type: e.event_type, interaction_id: interaction, context_id: context, agent_id: agent,
        channel_id: str(b.channelId), occurred_at: occurred || receivedAt, received_at: receivedAt,
        details: Object.keys(details).length ? details : null,
      });
      if (interaction) {
        out.interactions.push({
          event_id: e.id, workspace_id: e.workspace_id, event_type: e.event_type, interaction_id: interaction, agent_id: agent,
          channel_type: str(b.channel), protocol: str(b.protocol),
          // Hipótese: transferência = aguardando humano. O SQL só avança RUNNING → WAITING → RESOLVED; a API reconcilia.
          status: e.event_type === 'onFinishInteraction' ? 'RESOLVED' : (e.event_type === 'onTransfer' ? 'WAITING' : 'RUNNING'),
          start_at: toIso(b.startAt), transfer_at: toIso(b.transferAt), resolved_at: toIso(b.finishAt),
          human_user_id: str(b.humanId), category_name: str(b.category), observation: str(b.observation),
        });
      }
    } else if (e.event_type === 'onLackKnowLedge') {
      // Guardado bruto para a automação 9 (tabela própria virá com ela); nada a normalizar aqui.
      if (!str(b.question)) { fail('question_missing'); continue; }
      out.processed.push({ id: e.id });
    } else {
      fail('unknown_event');
    }
  }
  return out;
}

// Parâmetro JSON para o SQL, já limpo de caracteres que o jsonb rejeita.
function sqlJson(v) {
  return JSON.stringify(deepClean(v));
}

// Um item por evento: cada evento é gravado à parte, para que um evento que o banco recuse
// (evento venenoso) não derrube os outros do lote.
function perEvent(events) {
  return (events || []).map((e) => {
    const n = normalizeEvents([e]);
    return { event_id: Number(e.id), messages: sqlJson(n.messages), interaction_events: sqlJson(n.interaction_events),
      interactions: sqlJson(n.interactions), processed: sqlJson(n.processed), failed: sqlJson(n.failed),
      contract_error: n.failed.length ? n.failed[0].error : null };
  });
}

// Resumo do lote: eventos sem linha de resultado (gravação recusada) voltam à fila com espera.
function batchSummary(claimed, outputs, mask) {
  const okIds = new Set((outputs || []).filter((o) => o && o.event_id !== undefined && o.processed !== undefined).map((o) => String(o.event_id)));
  const failed = claimed.filter((c) => !okIds.has(String(c.event_id))).map((c) => ({ id: Number(c.event_id) }));
  const errs = (outputs || []).filter((o) => o && o.error !== undefined)
    .map((o) => (mask || String)(String((o.error && o.error.message) || o.error)).slice(0, 200));
  const sum = (k) => (outputs || []).reduce((a, o) => a + (Number(o && o[k]) || 0), 0);
  return {
    claimed: claimed.length, ok: failed.length === 0, apply_failed: failed.length, failed_ids: JSON.stringify(failed),
    error_text: `apply_failed: ${errs[0] || 'sem resultado do banco'}`,
    written: { messages: sum('messages'), interaction_events: sum('interaction_events'), interactions: sum('interactions') },
    processed: sum('processed'), waiting: sum('waiting'), failed: sum('failed'),
    contract_failures: claimed.map((c) => c.contract_error).filter(Boolean),
  };
}

// Motivo e evento de uma recusa sem cliente (registrada no máximo uma vez por hora por motivo; sem o segredo).
function refusalOf(prep, event) {
  return { reason: prep.ok ? 'invalid_secret' : prep.reason, event: /^[A-Za-z]{1,40}$/.test(String(event || '')) ? event : 'desconhecido' };
}

if (typeof module !== 'undefined') {
  module.exports = { deepClean, perEvent, batchSummary, sqlJson, refusalOf, prepareInbound, inboundResponse, normalizeEvents, isInternalMessage, safeHeaders, toIso, nativeKey, agentOf, WEBHOOK_EVENTS, SECRET_FORMAT };
}
