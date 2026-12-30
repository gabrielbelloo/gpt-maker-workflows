// Lógica do agente analista (GPTM | CORE | ANALISTA | CHAMADA e EXECUTOR).
// Funções puras: testadas em tests/workflows/analyst.test.mjs e embutidas nos Code nodes
// pelo workflows/tools/build.py (src/mask.js vem antes; o registro de prompts entra como
// "const PROMPTS = <json>" gerado a partir de workflows/prompts/).
//
// Regras (ARCHITECTURE §4, engineering.md): prompt versionado + transcrição JSON;
// contextId novo por chamada; resposta só JSON, validada por schema; toda evidência
// aponta para uma mensagem da transcrição com trecho literal; saída inválida tem uma
// nova tentativa e, persistindo, o job falha sem efeito.

const analystMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('./mask.js').maskPersonalData;

const MAX_CALLS = 2;                 // chamada + uma nova tentativa (saída inválida)
const MAX_MESSAGE_CHARS = 2000;      // por mensagem na transcrição
// O GPT Maker corta cada texto em 4.196 caracteres, sem aviso (D-077). O que não cabe vai antes, em partes guardadas
// no contexto (add-message: não gera resposta nem gasta crédito). 12 partes é o máximo testado; passando disso, saem as mensagens mais antigas.
const MAX_PROMPT_CHARS = 4000;
const MAX_PART_CHARS = 3900;         // conteúdo de uma parte, sem o cabeçalho
const MAX_PARTS = 12;
const CONTEXT_PREFIX = 'gptm-analyst-';
const CHAT_NAME = 'GPTM ANALISTA';
const TIMEOUT_MS = 90000;
const PART_TIMEOUT_MS = 30000;
const MAX_CONTEXT_CHARS = 8000;      // dados do cliente enviados com a tarefa (x-context do schema)
const MIN_QUOTE_CHARS = 3;           // trecho de evidência (após normalizar): evita "a" como prova
// Limites de operação do EXECUTOR (um lugar só; os nodes leem do node "Parametros").
const EXECUTOR_LIMITS = { batch: 3, max_running: 3, max_attempts: 5, max_messages: 200 };

// Schema embutido para "$ref": "#evidence".
const EVIDENCE_SCHEMA = {
  type: 'array', maxItems: 20,
  items: {
    type: 'object', required: ['message_id', 'quote'], additionalProperties: false,
    properties: { message_id: { type: 'string', maxLength: 20 }, quote: { type: 'string', maxLength: 500 } },
  },
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Só chaves próprias: "constructor", "__proto__", "toString" vindos do modelo não acham nada no protótipo.
function own(obj, key) {
  return obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

// 20 hex: 11 do relógio (ms) + 9 aleatórios (crypto quando disponível). Único por chamada; não é segredo.
function defaultRandom() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.getRandomValues === 'function') { const b = new Uint32Array(1); c.getRandomValues(b); return b[0] / 2 ** 32; }
  return Math.random();
}
function newContextId(now = Date.now(), random = defaultRandom) {
  let r = '';
  for (let i = 0; i < 9; i += 1) r += Math.floor(random() * 16).toString(16);
  return CONTEXT_PREFIX + (now % 16 ** 11).toString(16).padStart(11, '0') + r;
}

// Dia da mensagem no fuso do Brasil: o modelo precisa saber o que é antigo.
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
function dayOfMessage(sentAt) {
  const d = new Date(sentAt);
  return sentAt && !Number.isNaN(d.getTime()) ? DAY.format(d) : null;
}

// Corta sem partir um emoji ao meio.
function cut(text, max) {
  if (text.length <= max) return text;
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xD800 && code <= 0xDBFF ? max - 1 : max);
}

// Transcrição com IDs curtos (m1, m2…) em ordem cronológica; o mapa devolve o ID real. Já dividida em até maxParts partes,
// sempre entre duas mensagens, montadas da mais nova para a mais antiga: o que sobra de fora são as mais antigas (dropped).
function buildTranscript(messages, maxParts = MAX_PARTS) {
  const list = (Array.isArray(messages) ? messages : [])
    .filter((m) => isPlainObject(m) && typeof m.id === 'string')
    .map((m) => ({ id: m.id, role: ['user', 'assistant', 'system'].includes(m.role) ? m.role : 'system',
      type: typeof m.type === 'string' ? m.type : null, text: typeof m.text === 'string' ? m.text : '', sent_at: m.sent_at || null }))
    .sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
  const all = list.map((m, i) => {
    const out = { id: `m${i + 1}`, role: m.role, text: cut(m.text, MAX_MESSAGE_CHARS) };
    if (m.type && m.type !== 'TEXT') out.type = m.type;
    const date = dayOfMessage(m.sent_at);
    if (date) out.date = date;
    // Aspas e quebras de linha dobram de tamanho no JSON: uma mensagem sozinha ainda precisa caber numa parte.
    while (JSON.stringify(out).length > MAX_PART_CHARS - 2) out.text = cut(out.text, Math.floor(out.text.length * 0.8));
    return out;
  });
  const parts = [];
  let current = [];
  let size = 2;
  let first = all.length;
  for (; first > 0; first -= 1) {
    const length = JSON.stringify(all[first - 1]).length + 1;
    if (current.length && size + length > MAX_PART_CHARS) {
      if (parts.length + 1 >= maxParts) break;
      parts.unshift(current); current = []; size = 2;
    }
    current.unshift(all[first - 1]);
    size += length;
  }
  if (current.length) parts.unshift(current);
  const items = all.slice(first);
  const idMap = Object.create(null);
  const texts = Object.create(null);
  const roles = Object.create(null);
  items.forEach((it) => { const idx = Number(it.id.slice(1)) - 1; idMap[it.id] = list[idx].id; texts[it.id] = it.text; roles[it.id] = it.role; });
  return { items, parts, idMap, texts, roles, dropped: first, hasUserText: items.some((it) => it.role === 'user' && it.text.trim() !== '') };
}

// JSON com os campos de config.rules.<tarefa> que o schema pede em "x-context" (ex.: a lista de produtos). Reservados:
// "record" é o que o banco já sabe do assunto (registro comercial ou atendimentos anteriores) e "today" é o dia de hoje no fuso do Brasil.
// Os outros campos da regra (nota de corte, por exemplo) não vão ao modelo. Nulo: grande demais.
function contextBlock(schema, rules, record, now) {
  const keys = Array.isArray(schema['x-context']) ? schema['x-context'] : [];
  if (!keys.length) return '';
  const json = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
  const r = json(rules), reserved = { record: json(record) || {}, today: dayOfMessage(new Date(now).toISOString()) };
  const text = JSON.stringify(Object.fromEntries(keys.map((k) => [k, own(reserved, k) ? reserved[k] : own(r, k) ? r[k] : null])));
  return text.length > MAX_CONTEXT_CHARS ? null : text;
}

// Pedido inteiro num texto só, quando cabe; senão {parts, prompt}: as partes são guardadas antes, na ordem, e o prompt aponta para elas.
// Nulo: a instrução sozinha não cabe.
function buildPrompt(instruction, context, messages) {
  const task = `TAREFA:\n${instruction.trim()}\n\n`;
  const data = context ? `DADOS DO CLIENTE (JSON):\n${context}\n\n` : '';
  const where = (n) => (n === 1 ? 'na parte já enviada' : `nas ${n} partes já enviadas`);
  const talkAt = (n, dropped) => `CONVERSA (JSON): ${where(n)}${dropped ? `; as ${dropped} mensagens mais antigas ficaram de fora` : ''}.`;
  const whole = buildTranscript(messages);
  const single = `${task}${data}CONVERSA (JSON):\n${JSON.stringify(whole.items)}`;
  if (!whole.dropped && single.length <= MAX_PROMPT_CHARS) return { transcript: whole, parts: [], prompt: single };
  const chunks = [];
  if ((task + data + talkAt(MAX_PARTS, 99999)).length > MAX_PROMPT_CHARS) {
    for (let rest = context; rest.length; rest = rest.slice(chunks[chunks.length - 1].length)) chunks.push(cut(rest, MAX_PART_CHARS));
  }
  const transcript = chunks.length ? buildTranscript(messages, MAX_PARTS - chunks.length) : whole;
  const name = (what, k, n) => `PARTE ${k + 1} DE ${n} ${what}:\n`;
  const parts = chunks.map((c, k) => name('DOS DADOS DO CLIENTE (JSON)', k, chunks.length) + c)
    .concat(transcript.parts.map((p, k) => name('DA CONVERSA (JSON)', k, transcript.parts.length) + JSON.stringify(p)));
  const prompt = task + (chunks.length ? `DADOS DO CLIENTE (JSON): ${where(chunks.length)}.\n\n` : data) + talkAt(transcript.parts.length, transcript.dropped);
  return prompt.length > MAX_PROMPT_CHARS ? null : { transcript, parts, prompt };
}

// job: linha de analysis-subjects + dados do job (numa nova tentativa, também runs e attempt).
// Devolve os pedidos ao cliente (client_parts, na ordem, e client_input por último) ou um desfecho sem chamada.
function prepareCall(job, prompts, now = Date.now(), random = defaultRandom) {
  const attempt = Number.isInteger(job.attempt) && job.attempt > 0 ? job.attempt : 1;
  const original = Object.assign({}, job);
  delete original.runs; delete original.attempt; delete original.next;
  const base = {
    job: original,
    job_id: job.job_id, workspace_id: job.workspace_id, task: job.job_type, prompt_version: job.prompt_version || null,
    model: job.model || null, analysis_workspace_id: job.analysis_workspace_id || null, analyst_agent_id: job.analyst_agent_id || null,
    attempt, runs: Array.isArray(job.runs) ? job.runs : [],
  };
  const stop = (outcome, error) => Object.assign(base, { next: 'finish', outcome, error });
  if (job.task_enabled !== true) return stop('skipped', 'tarefa desligada ou removida da configuração');
  if (!base.analysis_workspace_id || !base.analyst_agent_id || !/^[A-Za-z0-9]{1,64}$/.test(base.analyst_agent_id)) {
    return stop('failed', 'config: analysis.workspace_id/agent_id ausente ou inválido');
  }
  if (job.analysis_allowed !== true) return stop('failed', 'config: workspace de análise não permitido para este cliente');
  const entry = own(prompts, base.task) && own(prompts[base.task], base.prompt_version) ? prompts[base.task][base.prompt_version] : null;
  if (!entry || typeof entry.instruction !== 'string' || !isPlainObject(entry.schema)) {
    return stop('failed', `prompt não encontrado: ${base.task}/${base.prompt_version}`);
  }
  let messages = job.messages;
  if (typeof messages === 'string') { try { messages = JSON.parse(messages); } catch (e) { messages = []; } }
  if (!buildTranscript(messages).hasUserText) return stop('skipped', 'sem mensagem de cliente com texto');
  const context = contextBlock(entry.schema, job.task_rules, job.record, now);
  if (context === null) return stop('failed', `config: rules.${base.task} passa de ${MAX_CONTEXT_CHARS} caracteres`);
  const built = buildPrompt(entry.instruction, context, messages);
  if (!built) return stop('failed', `prompt ${base.task}/${base.prompt_version} passa de ${MAX_PROMPT_CHARS} caracteres`);
  const tr = built.transcript;
  const contextId = newContextId(now, random);
  return Object.assign(base, {
    next: 'call', context_id: contextId, started_at: now, id_map: tr.idMap, texts: tr.texts, roles: tr.roles, transcript_dropped: tr.dropped,
    client_parts: built.parts.map((text, k) => ({
      workspace_id: base.analysis_workspace_id, method: 'POST', path: `/v2/agent/${base.analyst_agent_id}/add-message`,
      body: { contextId, prompt: text, role: 'user' }, timeout_ms: PART_TIMEOUT_MS, return_errors: true, ref: `${contextId}#${k + 1}`,
    })),
    client_input: {
      workspace_id: base.analysis_workspace_id, method: 'POST', path: `/v2/agent/${base.analyst_agent_id}/conversation`,
      body: { contextId, prompt: built.prompt, chatName: CHAT_NAME }, timeout_ms: TIMEOUT_MS, return_errors: true, ref: contextId,
    },
  });
}

// Texto da resposta → objeto JSON (aceita cerca ```json e texto em volta, como no benchmark).
function parseJson(text) {
  if (typeof text !== 'string' || !text.trim()) return { value: null, mode: 'vazio' };
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { return { value: JSON.parse(t), mode: t === text.trim() ? 'estrito' : 'com_cerca' }; } catch (e) { /* segue */ }
  const m = /\{[\s\S]*\}/.exec(t);
  if (m) { try { return { value: JSON.parse(m[0]), mode: 'extraido' }; } catch (e) { /* segue */ } }
  return { value: null, mode: 'invalido' };
}

// Subconjunto de JSON Schema (ver workflows/prompts/README.md). Devolve a lista de erros.
function validateSchema(value, schema, path = '$') {
  if (schema && schema.$ref === '#evidence') schema = EVIDENCE_SCHEMA;
  const errors = [];
  const types = Array.isArray(schema.type) ? schema.type : (schema.type ? [schema.type] : []);
  const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  const matches = (t) => (t === 'integer' ? Number.isInteger(value) : t === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeOf(value) === t);
  if (types.length && !types.some(matches)) return [`${path}: esperado ${types.join('|')}, veio ${typeOf(value)}`];
  if (schema.enum && !schema.enum.some((e) => e === value)) errors.push(`${path}: fora de ${JSON.stringify(schema.enum)}`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: < ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: > ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: texto longo demais`);
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: itens demais`);
    if (schema.items) value.forEach((v, i) => errors.push(...validateSchema(v, schema.items, `${path}[${i}]`)));
  }
  if (isPlainObject(value)) {
    for (const k of schema.required || []) if (!own(value, k)) errors.push(`${path}.${k}: obrigatório`);
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (own(props, k)) errors.push(...validateSchema(v, props[k], `${path}.${k}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${k}: campo não previsto`);
    }
  }
  return errors;
}

const norm = (s) => String(s).normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
  .replace(/\s+/g, ' ').trim().toLowerCase();

// Confere uma lista de evidências: ID da transcrição + trecho literal (espaços e caixa ignorados).
function evidenceOk(list, idMap, texts) {
  if (!Array.isArray(list)) return false;
  return list.every((e) => {
    if (!isPlainObject(e) || typeof e.message_id !== 'string' || !own(idMap, e.message_id) || !own(texts, e.message_id)) return false;
    const quote = norm(String(e.quote || '').replace(/^["'“”…. ]+|["'“”…. ]+$/g, ''));
    return quote.length >= MIN_QUOTE_CHARS && norm(texts[e.message_id]).includes(quote);
  });
}

// Troca IDs curtos pelos reais (trecho mascarado ao gravar) e descarta itens de listas com evidência
// ausente, vazia ou inexistente. Evidência inválida na raiz ou num objeto fora de lista invalida a resposta.
// only ("x-evidence-role" do schema: {roles, role}): trechos de mensagens de outro papel são ignorados, em qualquer nível.
function checkEvidence(output, idMap, texts, only = null) {
  const mine = (list) => (only && Array.isArray(list)
    ? list.filter((e) => !isPlainObject(e) || !own(only.roles, e.message_id) || only.roles[e.message_id] === only.role) : list);
  let dropped = 0;
  let badObject = null;
  const realIds = (list) => list.map((e) => ({ message_id: idMap[e.message_id], quote: analystMask(e.quote) }));
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      const kept = [];
      node.forEach((item, i) => {
        if (isPlainObject(item) && own(item, 'evidence')) {
          const list = mine(item.evidence);
          if (!Array.isArray(list) || !list.length || !evidenceOk(list, idMap, texts)) { dropped += 1; return; }
          kept.push(walk(item, `${path}[${i}]`));
          return;
        }
        kept.push(walk(item, `${path}[${i}]`));
      });
      return kept;
    }
    if (isPlainObject(node)) {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        if (k === 'evidence') {
          const list = mine(v);
          if (!evidenceOk(list, idMap, texts)) { badObject = badObject || `${path}.evidence`; out[k] = v; } else out[k] = realIds(list);
        } else out[k] = walk(v, `${path}.${k}`);
      }
      return out;
    }
    return node;
  };
  const result = walk(output, '$');
  if (badObject) return { ok: false, error: `evidência inexistente na transcrição (${badObject})`, dropped };
  return { ok: true, output: result, dropped };
}

// Uma resposta por pedido (partes e conversa). Parte que não foi guardada anula a análise: a IA teria julgado sem a conversa inteira.
// Item de erro do subworkflow (sem "ok") é falha transitória: a fila tenta de novo mais tarde.
function callResult(state, results) {
  const list = (Array.isArray(results) ? results : [results]).map((r) => (r && r.ok !== undefined ? r
    : { ok: false, error_class: 'transient', error_code: 'subworkflow_error', error: String((r && r.error && r.error.message) || (r && r.error) || 'sem resultado') }));
  const bad = list.find((r) => r.ok !== true);
  if (bad) return bad;
  const expected = (state.client_parts || []).length + 1;
  if (list.length !== expected) return { ok: false, error_class: 'transient', error_code: 'subworkflow_error', error: `${list.length} respostas para ${expected} pedidos` };
  return list.find((r) => r.ref === state.context_id) || list[list.length - 1];
}

// state: saída de prepareCall (next 'call'); clientResults: saídas do cliente (return_errors), uma por pedido.
// Decide: 'retry_call' (nova chamada, novo contextId) ou desfecho final do job.
function evaluateCall(state, clientResults, prompts, now = Date.now()) {
  const run = {
    workspace_id: state.workspace_id, job_id: state.job_id, task: state.task, prompt_version: state.prompt_version, model: state.model,
    analysis_workspace_id: state.analysis_workspace_id, analyst_agent_id: state.analyst_agent_id, context_id: state.context_id,
    attempt: state.attempt, latency_ms: Math.max(0, Math.round(now - (state.started_at || now))),
    success: false, valid: false, output: null, dropped_items: 0, error: null,
  };
  const r = callResult(state, clientResults);
  let invalid = null;
  let finalOutcome = null;
  let apiFailure = false;
  if (r.ok !== true) {
    run.error = analystMask(`${r.error_class || 'permanent'} ${r.error_code || 'sem_codigo'}: ${r.error || 'sem resposta'}`).slice(0, 300);
    apiFailure = r.error_code === 'api_reported_failure' || r.error_code === 'api_error';                   // HTTP 200 com success:false
    if (apiFailure) invalid = run.error;
    else finalOutcome = r.error_class === 'transient' ? 'retry' : 'failed';                                  // fila decide (espera) ou falha
  } else {
    const message = r.data && typeof r.data.message === 'string' ? r.data.message : '';
    run.success = message.trim() !== '';
    if (!run.success) invalid = 'mensagem vazia';
    else {
      const parsed = parseJson(message);
      if (!isPlainObject(parsed.value)) invalid = `JSON inválido (${parsed.mode})`;
      else {
        const schema = prompts[state.task][state.prompt_version].schema;
        const errors = validateSchema(parsed.value, schema);
        if (errors.length) invalid = `schema: ${errors.slice(0, 3).join('; ')}`;
        else {
          const role = schema['x-evidence-role'];
          const ev = checkEvidence(parsed.value, state.id_map, state.texts, role ? { roles: state.roles, role } : null);
          run.dropped_items = ev.dropped;
          if (!ev.ok) invalid = ev.error;
          else { run.valid = true; run.output = ev.output; }
        }
      }
    }
    if (invalid) run.error = analystMask(invalid).slice(0, 300);
  }
  const runs = state.runs.concat([run]);
  if (run.valid) return finish(state, runs, 'done', null, run.context_id, run.output);
  if (finalOutcome) return finish(state, runs, finalOutcome, run.error);
  if (state.attempt < MAX_CALLS) return Object.assign({}, state.job, { next: 'retry_call', runs, attempt: state.attempt + 1 });
  // success:false repetido (crédito, indisponibilidade): a fila tenta de novo mais tarde, com espera.
  if (apiFailure) return finish(state, runs, 'retry', `API recusou ${MAX_CALLS} chamadas: ${run.error}`);
  return finish(state, runs, 'failed', `saída inválida após ${MAX_CALLS} chamadas: ${run.error}`);
}

function finish(state, runs, outcome, error, validContextId = null, output = null) {
  return {
    next: 'finish', job_id: state.job_id, workspace_id: state.workspace_id, task: state.task, outcome,
    error: error ? analystMask(error).slice(0, 300) : null, valid_context_id: validContextId, output, runs,
  };
}

// Resultado devolvido a quem chamou (CHAMADA → EXECUTOR) para um job sem chamada (config/vazio).
function stopResult(state) {
  return finish(state, state.runs || [], state.outcome, state.error);
}

// EXECUTOR: junta jobs reivindicados e resultados da CHAMADA (casados por job_id; um item de erro
// do subworkflow, sem job_id, vale para o job da mesma posição) → parâmetros do analysis-finish.sql.
function consolidate(jobs, results) {
  const byId = new Map();
  (results || []).forEach((r, i) => {
    const id = r && r.job_id !== undefined && r.job_id !== null ? Number(r.job_id) : (jobs[i] ? Number(jobs[i].job_id) : null);
    if (id !== null && !byId.has(id)) byId.set(id, r);
  });
  const runs = [];
  const outcomes = [];
  for (const job of jobs) {
    const r = byId.get(Number(job.job_id));
    if (!r || !['done', 'failed', 'retry', 'skipped'].includes(r.outcome)) {
      const why = r && r.error ? (typeof r.error === 'string' ? r.error : r.error.message || 'erro') : 'sem resultado';
      outcomes.push({ job_id: Number(job.job_id), outcome: 'retry', error: analystMask(`subworkflow: ${why}`).slice(0, 300), valid_context_id: null });
      continue;
    }
    (r.runs || []).forEach((run) => runs.push(run));
    outcomes.push({ job_id: Number(job.job_id), outcome: r.outcome, error: r.error || null, valid_context_id: r.valid_context_id || null });
  }
  return { runs, outcomes };
}

// Itens no formato do GPTM | CORE | ERROS | TRATAMENTO para jobs que falharam de vez.
function failureEvents(failedJobs) {
  let list = failedJobs;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch (e) { list = []; } }
  return (Array.isArray(list) ? list : []).map((f) => ({
    workspace_id: f.workspace_id || null, workflow: { name: 'GPTM | CORE | ANALISTA | EXECUTOR' },
    execution: { id: `analysis:job:${f.job_id}`, lastNodeExecuted: 'Analisar',
      error: { message: analystMask(`ANALISTA permanent job ${f.job_id} ${f.task}: ${f.error || 'falhou'}`).slice(0, 500) } },
  }));
}

if (typeof module !== 'undefined') {
  module.exports = { EXECUTOR_LIMITS, prepareCall, evaluateCall, stopResult, consolidate, failureEvents, parseJson, validateSchema, checkEvidence, buildTranscript, buildPrompt, newContextId, MAX_CALLS, MAX_PROMPT_CHARS, MAX_PART_CHARS, MAX_PARTS };
}
