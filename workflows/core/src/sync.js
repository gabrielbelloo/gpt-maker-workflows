// Lógica do subworkflow GPTM | CORE | SINCRONIZACAO | WORKSPACE.
// Funções puras: testadas em tests/workflows/sync.test.mjs e embutidas nos Code nodes.
//
// Fluxo: planRequests → cliente GPT Maker → normalize → SQL de gravação →
//        messageRequests → (lotes) cliente → normalizeMessages → SQL de mensagens → marcas d'água.
// Pedidos e respostas do cliente são casados pela referência (ref), nunca pela posição.

const SYNC_LIMITS = {
  // nome: [padrão, mínimo, máximo] — sobrescrevíveis por cliente em tenant_configs.config.sync
  interactions_lookback_hours: [72, 1, 720],
  open_lookback_days: [30, 1, 90],
  initial_import_days: [90, 1, 3650],
  overlap_ms: [5 * 60 * 1000, 0, 3600 * 1000],
  max_chats_per_run: [500, 1, 2000],
  message_batch_size: [25, 1, 100],
};
const FUTURE_TOLERANCE_MS = 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const CHAT_API_ID = /^public-api-([0-9A-Fa-f]{32})?-(.+)$/;

// Configuração validada: valor fora do intervalo ou não numérico volta ao padrão.
function syncConfig(raw) {
  const cfg = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const [k, [def, min, max]] of Object.entries(SYNC_LIMITS)) {
    const n = num(src[k]);
    cfg[k] = n !== null && n >= min && n <= max ? n : def;
  }
  return cfg;
}

// O Postgres devolve bigint como texto ao n8n: aceitar número ou texto numérico.
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Remove o caractere NUL (o Postgres rejeita em text/jsonb e travaria o lote inteiro).
function clean(v) {
  return typeof v === 'string' ? v.replace(/\u0000/g, '') : v;
}

function str(v) {
  const s = clean(v);
  return typeof s === 'string' && s.trim() !== '' ? s.trim() : null;
}

function toIso(ms) {
  const n = num(ms);
  if (n === null || n <= 0 || n > 8.64e15) return null;
  return new Date(n).toISOString();
}

// Hash curto e estável (FNV-1a 32 bits) para citar um chat em falhas sem expor o ID.
function shortHash(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// "public-api-<agentId>-<contextId>" (chats criados pela API de conversa; confirmado por teste).
function contextIdOf(chatId) {
  const m = CHAT_API_ID.exec(String(chatId || ''));
  return m ? m[2] : null;
}

// Só dígitos com "+". Formato de origem (com ou sem DDI) é hipótese: sem DDI fica como veio.
function normalizePhone(v) {
  const digits = String(v ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

// state: linha de sync-state.sql. Devolve as leituras pedidas ao cliente GPT Maker.
function planRequests(workspaceId, state, config, nowMs) {
  const cfg = syncConfig(config);
  const now = num(nowMs) ?? Date.now();
  const firstRunLimit = now - cfg.initial_import_days * DAY_MS;
  const ws = encodeURIComponent(workspaceId);
  const base = { workspace_id: workspaceId, method: 'GET', paginate: true, page_size: 100, max_pages: 1000, return_errors: true };
  const req = (resource, extra) => Object.assign({ ref: resource, resource, path: `/v2/workspace/${ws}/${resource}` }, base, extra || {});

  const iw = num(state && state.interactions_watermark_ms);
  let interactionsLimit = firstRunLimit;
  if (iw !== null) {
    // Relê a janela de retroatividade e os atendimentos ainda abertos (status muda sem mudar startAt),
    // mas nunca mais que open_lookback_days para trás.
    interactionsLimit = iw - cfg.interactions_lookback_hours * 3600 * 1000;
    const open = num(state.oldest_open_interaction_ms);
    if (open !== null) interactionsLimit = Math.min(interactionsLimit, Math.max(open - 1, now - cfg.open_lookback_days * DAY_MS));
  }
  const cw = num(state && state.chats_watermark_ms);
  const chatsLimit = cw !== null ? cw - cfg.overlap_ms : firstRunLimit;
  return [
    req('agents'),
    req('channels'),
    req('interactions', { stop_when: { field: 'startAt', at_or_below: interactionsLimit } }),
    req('chats', { stop_when: { field: 'time', at_or_below: chatsLimit } }),
  ];
}

function mergeContact(map, c) {
  if (!c.contact_id) return;
  const prev = map.get(c.contact_id);
  if (!prev) { map.set(c.contact_id, c); return; }
  for (const k of ['name', 'phone_e164', 'email']) if (!prev[k] && c[k]) prev[k] = c[k];
  if (c.first_seen_at && (!prev.first_seen_at || c.first_seen_at < prev.first_seen_at)) prev.first_seen_at = c.first_seen_at;
  if (c.last_seen_at && (!prev.last_seen_at || c.last_seen_at > prev.last_seen_at)) prev.last_seen_at = c.last_seen_at;
}

function uniqueBy(rows, key) {
  const map = new Map();
  for (const r of rows) if (r[key]) map.set(r[key], r);
  return [...map.values()];
}

// Maior data lida, ignorando datas no futuro (relógio errado não pode empurrar a marca d'água).
function watermarkOf(rows, field, now) {
  let max = null;
  for (const r of rows) {
    const v = num(r[field]);
    if (v !== null && v <= now + FUTURE_TOLERANCE_MS && (max === null || v > max)) max = v;
  }
  return max;
}

function errorText(e) {
  if (typeof e === 'string') return e.slice(0, 300);
  if (e && typeof e.message === 'string') return e.message.slice(0, 300);
  return 'sem resultado';
}

function resultError(resource, r, extra) {
  return Object.assign({ resource, error_class: r.error_class === 'transient' ? 'transient' : 'permanent',
    error_code: r.error_code || 'no_result', error: errorText(r.error) }, extra || {});
}

// plan: itens de planRequests; results: saídas do cliente (casadas por ref).
function normalize(plan, results, nowMs) {
  const now = num(nowMs) ?? Date.now();
  const out = { agents: [], channels: [], interactions: [], chats: [], contacts: [], watermarks: [], errors: [], counts: {}, future_items: 0 };
  const byRef = new Map((results || []).filter((r) => r && typeof r.ref === 'string').map((r) => [r.ref, r]));
  const contacts = new Map();
  for (const req of plan) {
    const r = byRef.get(req.ref) || {};
    if (r.ok !== true || !Array.isArray(r.data)) {
      out.errors.push(resultError(req.resource, r));
      continue;
    }
    if (r.truncated) {
      out.errors.push({ resource: req.resource, error_class: 'permanent', error_code: 'truncated', error: `limite de ${req.max_pages} páginas atingido` });
    }
    const rows = r.data.filter((x) => x && typeof x === 'object' && str(x.id));
    out.counts[req.resource] = rows.length;
    if (req.resource === 'agents') {
      out.agents = uniqueBy(rows.map((a) => ({ agent_id: str(a.id), name: str(a.name) || str(a.id), agent_type: str(a.type), api_status: str(a.status) })), 'agent_id');
    } else if (req.resource === 'channels') {
      out.channels = uniqueBy(rows.map((c) => ({
        channel_id: str(c.id), channel_type: str(c.type) || 'UNKNOWN', name: str(c.name) || str(c.id),
        agent_id: str(c.agentId), connected: typeof c.connected === 'boolean' ? c.connected : null,
      })), 'channel_id');
    } else if (req.resource === 'interactions') {
      out.interactions = uniqueBy(rows.map((x) => ({
        interaction_id: str(x.id), chat_id: str(x.chatId), agent_id: str(x.agentId), contact_id: str(x.contactId),
        channel_type: str(x.channelType), protocol: x.protocol == null ? null : str(String(x.protocol)), status: str(x.status),
        start_at: toIso(x.startAt), transfer_at: toIso(x.transferAt), resolved_at: toIso(x.resolvedAt),
        human_user_id: str(x.userId), category_id: str(x.categoryId), category_name: str(x.categoryName), observation: str(x.observation),
      })), 'interaction_id');
      for (const x of rows) {
        mergeContact(contacts, { contact_id: str(x.contactId), name: str(x.contactName), phone_e164: normalizePhone(x.contactPhone),
          email: str(x.contactEmail), first_seen_at: toIso(x.startAt), last_seen_at: toIso(x.resolvedAt || x.startAt) });
      }
      out.future_items += rows.filter((x) => num(x.startAt) > now + FUTURE_TOLERANCE_MS).length;
      if (!r.truncated) out.watermarks.push({ resource: 'interactions', last_seen_at: toIso(watermarkOf(rows, 'startAt', now)) });
    } else if (req.resource === 'chats') {
      out.chats = uniqueBy(rows.map((c) => ({
        chat_id: str(c.id), context_id: contextIdOf(str(c.id)), agent_id: str(c.agentId), channel_id: str(c.channelId),
        contact_id: str(c.contactId), chat_type: str(c.type), human_talk: typeof c.humanTalk === 'boolean' ? c.humanTalk : null,
        finished: typeof c.finished === 'boolean' ? c.finished : null, created_at: toIso(c.createdAt),
        last_message_at: toIso(c.time), last_message_id: str(c.lastMessageId),
      })), 'chat_id');
      for (const c of rows) {
        mergeContact(contacts, { contact_id: str(c.contactId), name: null, phone_e164: normalizePhone(c.whatsappPhone),
          email: null, first_seen_at: toIso(c.createdAt), last_seen_at: toIso(c.time) });
      }
      out.future_items += rows.filter((x) => num(x.time) > now + FUTURE_TOLERANCE_MS).length;
      if (!r.truncated) out.watermarks.push({ resource: 'chats', last_seen_at: toIso(watermarkOf(rows, 'time', now)) });
    }
  }
  out.contacts = [...contacts.values()];
  return out;
}

// pending: linhas de sync-pending-chats.sql (chat_id, synced_through_ms, messages_synced_ms).
function messageRequests(workspaceId, pending, config) {
  const cfg = syncConfig(config);
  return (pending || []).filter((p) => p && str(p.chat_id)).map((p) => {
    const synced = num(p.messages_synced_ms);
    return {
      ref: p.chat_id, chat_id: p.chat_id, synced_through: toIso(p.synced_through_ms), is_new: synced === null,
      workspace_id: workspaceId, method: 'GET', path: `/v2/chat/${encodeURIComponent(p.chat_id)}/messages`,
      paginate: true, page_size: 100, max_pages: 1000, return_errors: true,
      // Mensagens: página 1 = mais novas; páginas vazias podem aparecer no meio (confirmado por teste).
      max_empty_pages: 3,
      stop_when: synced === null ? { field: 'sequence', at_or_below: 1 } : { field: 'time', at_or_below: synced - cfg.overlap_ms },
    };
  });
}

function mediaOf(m) {
  const media = {};
  for (const k of ['imageUrl', 'audioUrl', 'videoUrl', 'documentUrl', 'fileName']) if (str(m[k])) media[k] = str(m[k]);
  return Object.keys(media).length ? media : null;
}

// requests: pedidos do lote (messageRequests); results: respostas do cliente (casadas por ref = chat_id).
// Um chat só é marcado como sincronizado se a leitura chegou ao ponto pedido (stop_when) ou à
// sequência 1; terminar por páginas vazias antes disso é histórico incompleto (falha, nova tentativa).
function normalizeMessages(requests, results) {
  const out = { messages: [], done: [], failed: [], errors: [] };
  const byRef = new Map((results || []).filter((r) => r && typeof r.ref === 'string').map((r) => [r.ref, r]));
  for (const req of requests) {
    const r = byRef.get(req.ref) || {};
    const rows = r.ok === true && Array.isArray(r.data) ? r.data.filter((m) => m && str(m.id)) : [];
    for (const m of rows) {
      out.messages.push({
        message_id: str(m.id), chat_id: req.chat_id, role: str(m.role), message_type: str(m.type),
        text: typeof m.text === 'string' ? clean(m.text) : null, media: mediaOf(m), sent_at: toIso(m.time),
        sequence: Number.isInteger(m.sequence) ? m.sequence : null, agent_id: str(m.assistantId) || str(m.agentId),
        human_user_id: str(m.userId), has_error: typeof m.hasError === 'boolean' ? m.hasError : null,
        // O que aconteceu no atendimento (foi para a fila, uma pessoa assumiu...): só as notificações trazem (confirmado por teste).
        notification_type: typeof m.conversationNotificationType === 'string' && /^[A-Z_]{1,60}$/.test(m.conversationNotificationType) ? m.conversationNotificationType : null,
        human_user_name: str(m.userId) && str(m.userName) ? clean(m.userName).trim().slice(0, 120) || null : null,
      });
    }
    const reachedStart = rows.some((m) => Number.isInteger(m.sequence) && m.sequence <= 1);
    const complete = r.ok === true && Array.isArray(r.data) && !r.truncated
      && (r.ended_by === 'stop_when' || reachedStart || rows.length === 0);
    if (complete) {
      out.done.push({ chat_id: req.chat_id, synced_through: req.synced_through });
      continue;
    }
    out.failed.push({ chat_id: req.chat_id });
    const code = r.ok !== true ? (r.error_code || 'no_result') : (r.truncated ? 'truncated' : 'incomplete_history');
    out.errors.push(resultError('messages', Object.assign({}, r, { error_code: code,
      error: r.ok === true ? `leitura terminou em ${r.ended_by || 'fim'} antes do início do histórico` : r.error }), { chat_id: req.chat_id }));
  }
  out.messages = uniqueBy(out.messages, 'message_id');
  return out;
}

// Eventos no formato do Error Trigger, para GPTM | CORE | ERROS | TRATAMENTO.
// Referência estável por recurso/chat (sem ID da execução) e chat citado só por hash.
function failureEvents(workspaceId, errors) {
  return errors.map((e) => {
    const chat = e.chat_id ? `:chat#${shortHash(e.chat_id)}` : '';
    return {
      workspace_id: workspaceId,
      workflow: { name: 'GPTM | CORE | SINCRONIZACAO | WORKSPACE' },
      execution: {
        id: `sync:${e.resource}${chat}`,
        lastNodeExecuted: e.resource === 'messages' ? 'Ler mensagens' : 'Ler API',
        error: { message: `GPTMAKER_API ${e.error_class} ${e.error_code} - ws=${workspaceId}: ${e.resource}${chat}: ${errorText(e.error)}` },
      },
    };
  });
}

if (typeof module !== 'undefined') {
  module.exports = { planRequests, normalize, messageRequests, normalizeMessages, failureEvents, syncConfig,
    contextIdOf, normalizePhone, toIso, shortHash, clean, SYNC_LIMITS };
}
