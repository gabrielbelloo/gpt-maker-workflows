// Recuperador inteligente de oportunidades (automação 2, D-075). Funções puras: testadas em tests/workflows/recovery.test.mjs e
// embutidas em GPTM | VENDEDOR | RECUPERADOR | SELECAO (mask, actions, sheets, approvals e decisions de core/src antes).
//
// O banco escolhe as oportunidades paradas; o analista de IA escreve o rascunho (prompts/recovery_draft). Aqui só há regra fixa:
// - pedido de não contato vale mais que a resposta da IA e é procurado de novo nas mensagens do cliente;
// - rascunho com número, link ou promoção que não está na conversa é recusado;
// - nada vai para a fila de aprovação em modo sombra, sem o envio ligado ou em canal sem envio automático.
// O envio é do GPTM | CORE | ACAO | EXECUTOR, só depois da aprovação de uma pessoa.

const recMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const recAction = typeof messageAction === 'function' ? messageAction : require('../../core/src/actions.js').messageAction;
const recAp = typeof apDate === 'function' ? { apDate, approvalStatus } : require('../../core/src/approvals.js');
const recCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

const RECOVERY_LIMITS = { jobs: 50, start_hour: 8, min_chars: 20, max_chars: 500, expires_minutes: 4320 };
const RECOVERY_WHO = { workflow: 'GPTM | VENDEDOR | RECUPERADOR | SELECAO', prefix: 'recovery', label: 'RECUPERADOR' };
const AUTO_CHANNELS = ['Z_API', 'WHATSAPP']; // WhatsApp não oficial: sem janela de 24 h
const RECOVERY_STAGES = { curioso: 'Curioso', avaliando: 'Avaliando', negociando: 'Negociando', pronto: 'Pronto para comprar' };
const recJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const recObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const recNorm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const recWords = (s) => recNorm(s).replace(/[^a-z0-9]+/g, ' ').trim();

// Pedido claro para não ser contatado. Bloquear alguém por engano é aceitável (uma pessoa libera na planilha); insistir com quem
// pediu para parar, não. Falas comuns de venda ficam de fora: "me tira uma dúvida", "não me incomoda pagar", "quero parar de ligar um por um".
const OPT_OUT = [
  /\bnao (quero|desejo|gostaria de|aceito) mais (receber|contato|mensage|ser (contatad|contactad|incomodad|procurad))/,
  /\bnao (quero|desejo|gostaria de|aceito) (receber( mais)? (mensage|msg|contato|nada|propaganda|spam|oferta|notificac)|ser (contatad|contactad|incomodad|procurad))/,
  /\bnao quero (mais )?que (me|voces) (mand|envi|cham|lig|procur|entr)/,
  /\bnao me (mand|envi|cham|lig|contat|escrev)\w* mais\b/, /\bnao me (incomode|perturbe|procure)m?\b/, /\bnao (mand|envi)\w* mais (mensage|nada|msg)/,
  /\b(para|pare|parem)( de| com)( me)? (mand|envi|cham|lig|encher|incomod|perturb|(as|essas|estas) (mensage|msg))/, /\b(pode|podem|favor) parar (de|com)\b/,
  /\b(tir|remov|exclu|retir|apag|delet)\w*( o| os)? meus? (numero|contato|telefone|nome|cadastro|dados|whats)/,
  /\bme (tir|remov|exclu|retir)\w* (da|de|dessa|desta|desse|do)( sua| suas| seu)? (lista|base|cadastro|grupo|contato|disparo|mensage)/,
  /\bdescadastr/, /\bunsubscribe\b/, /\bvou (te |voces )?(bloquear|denunciar)\b/, /\b(isso|isto) e spam\b/,
];
const asksToStop = (text) => { const t = recWords(text); return t !== '' && OPT_OUT.some((r) => r.test(t)); };

// rules: configuração inteira do cliente (config.rules). Enviar exige duas chaves: modo sombra desligado e send_enabled.
function recoveryRules(rules, shadowMode) {
  const all = recJson(rules), own = recObj(all) && recObj(all.recovery_draft) ? all.recovery_draft : {}, intent = recObj(all) && recObj(all.intent) ? all.intent : {};
  const list = Array.isArray(own.products) ? own.products : Array.isArray(intent.products) ? intent.products : [];
  return { send: (shadowMode === false || shadowMode === 'false') && own.send_enabled === true,
    channels: Array.isArray(own.channel_types) ? own.channel_types.filter((c) => typeof c === 'string') : AUTO_CHANNELS,
    sources: [JSON.stringify(list), typeof own.guidelines === 'string' ? own.guidelines : ''] };
}

// Números comparados só pelos algarismos: "R$ 1.200,00" e "1200" são o mesmo.
const recNumbers = (s) => (String(s ?? '').match(/\d[\d.,]*/g) || []).map((x) => x.replace(/[.,]+$/, '').replace(/[.,]00$/, '').replace(/\D/g, ''));
const PROMOTION = /\b(descont|promoc|gratis|gratuit|brinde|bonus|cupom|ofert|cortesia|ultim[ao]s? (vaga|unidade|dia|chance)|so hoje|tempo limitado|condic\w+ especia)/g;
const LINK = /https?:\/\/|www\.|@|\b[a-z0-9-]+\.(com|net|org|br|io|ai|app|me|ly)\b/;

// O rascunho só pode citar o que está na conversa, no registro ou nas regras do cliente. Devolve o problema, ou ''.
function draftProblem(message, sources) {
  const text = String(message ?? '').trim(), known = sources.map((s) => String(s ?? ''));
  if (text.length < RECOVERY_LIMITS.min_chars) return 'mensagem vazia ou curta demais';
  if (text.length > RECOVERY_LIMITS.max_chars) return `mensagem com mais de ${RECOVERY_LIMITS.max_chars} caracteres`;
  if (/\[[^\]]*\]|\{|\}|<[^>]*>/.test(text)) return 'mensagem com campo a preencher';
  if (LINK.test(recNorm(text))) return 'mensagem com link ou e-mail';
  const numbers = new Set(known.flatMap(recNumbers));
  if (recNumbers(text).some((x) => !numbers.has(x))) return 'mensagem com número que não está na conversa';
  const all = known.map(recNorm).join(' ');
  if ((recNorm(text).match(PROMOTION) || []).some((x) => !all.includes(x))) return 'mensagem com promoção ou urgência que não está na conversa';
  return '';
}

// job: linha de recovery-jobs.sql. Devolve o que recovery-apply.sql grava:
// {status, reason, message, opt_out: {message_id, quote, by}, action}.
function recoveryPlan(job) {
  const plan = (status, reason, more) => Object.assign({ status, reason: recMask(String(reason || '')).slice(0, 500), message: null, opt_out: null, action: null }, more);
  const talk = (recJson(job.messages) || []).filter(recObj), revoked = new Set((recJson(job.revoked) || []).map(String));
  const optOut = (id, quote, by) => ({ opt_out: { message_id: String(id), quote: recMask(String(quote || '')).slice(0, 300), by } });
  // Mensagem que uma pessoa já liberou não vale como pedido novo.
  const asked = talk.filter((m) => m.role === 'user' && !revoked.has(String(m.id)) && asksToStop(m.text)).pop();
  if (asked) return plan('stopped', 'O cliente pediu para não receber mensagens.', optOut(asked.id, asked.text, 'rule'));
  const out = recJson(job.output);
  if (job.job_status !== 'done' || !recObj(out)) return plan('failed', 'a IA não devolveu uma resposta válida');
  if (out.action === 'stop') {
    const mine = new Set(talk.filter((m) => m.role === 'user').map((m) => String(m.id)));
    const e = (Array.isArray(out.evidence) ? out.evidence : []).find((x) => mine.has(String(x.message_id)));
    if (!e) return plan('failed', 'a IA apontou um pedido de não contato, mas sem mensagem do cliente que comprove');
    return plan('stopped', out.reason, revoked.has(String(e.message_id)) ? {} : optOut(e.message_id, e.quote, 'ai'));
  }
  if (out.action === 'wait') return plan('waiting', out.reason);
  if (out.action !== 'send') return plan('failed', 'a IA não devolveu uma resposta válida');
  const rules = recoveryRules(job.rules, job.shadow_mode);
  const message = String(out.message ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const problem = draftProblem(message, [...talk.map((m) => m.text), JSON.stringify(recJson(job.record) || {}), ...rules.sources]);
  if (problem) return plan('failed', problem);
  if (!rules.send) return plan('shadow', out.reason, { message });
  if (!rules.channels.includes(job.chat_type)) return plan('manual', out.reason, { message });
  const built = recAction({ workspace_id: job.workspace_id, source: 'vendedor:recuperador', idempotency_key: `recovery:${job.attempt_id}`, chat_id: job.chat_id, message, expires_minutes: RECOVERY_LIMITS.expires_minutes });
  return built.ok ? plan('proposed', out.reason, { message, action: built.actions[0] }) : plan('manual', out.reason, { message });
}

function recoverySituation(x) {
  const a = x.action;
  switch (x.status) {
    case 'drafting': return 'A IA está escrevendo';
    case 'proposed':
      if (!a) return 'Na aba Aprovações';
      if (a.status === 'pending_approval') return 'Aguardando decisão na aba Aprovações';
      if (a.status === 'failed') return 'Abordagem manual: o envio não foi aceito';
      return a.status === 'executed' ? `Enviada em ${recAp.apDate(a.executed_at)}` : recAp.approvalStatus(a);
    case 'manual': return 'Abordagem manual: canal sem envio automático';
    case 'shadow': return 'Modo sombra: nada será enviado';
    case 'waiting': return 'Esperando: ainda não é hora';
    case 'stopped': return 'Parada: o cliente pediu para não ser contatado';
    case 'cancelled': return recAp.approvalStatus({ status: 'cancelled', error: x.reason });
    default: return 'Sem mensagem: nova tentativa depois';
  }
}

function recoveryContact(o) {
  if (!o) return 'Sim';
  return o.source === 'human' ? `Não: ${o.by}, ${recAp.apDate(o.at)}` : `Não: o cliente pediu${o.quote ? ` ("${String(o.quote).slice(0, 120)}")` : ''}`;
}

// x: item de attempts em recovery-queue.sql.
function recoveryRow(x) {
  return { attempt_id: String(x.id), criada_em: recAp.apDate(x.created_at), cliente: recCore.contactLabel(x.contact), ultima_mensagem: recAp.apDate(x.baseline_at),
    nota: x.score ?? '', etapa: RECOVERY_STAGES[x.stage] || '', tentativa: x.message ? `${x.number} de ${x.max_attempts}` : '', mensagem: x.message || '',
    motivo: x.status === 'cancelled' ? '' : x.reason || '', situacao: recoverySituation(x), contatar: recoveryContact(x.opt_out) };
}

const RECOVERY_SHEET = {
  key: 'attempt_id', mark: 'criada_em', field: 'decisao', values: { 'NAO CONTATAR': 'block', LIBERAR: 'release' },
  id: (x) => x.id, row: recoveryRow, checked: ['criada_em', 'cliente'],
  // Já aplicado numa execução anterior que não conseguiu atualizar a planilha: só limpa a decisão.
  done: (x, r, d) => (d === 'block') === !!x.opt_out,
  notes: { changed: 'A linha mudou e já foi atualizada. Confira e decida de novo.', repeated: 'Havia linhas repetidas desta retomada. Decida de novo nesta linha.',
    unknown: 'Decisão desconhecida: use NÃO CONTATAR ou LIBERAR. Para enviar ou não a mensagem, use a aba Aprovações.' },
};

const evaluateRecovery = (sheetRows, attempts) => recCore.sheetDecisions(sheetRows, attempts, RECOVERY_SHEET);

// applied: IDs que recovery-decide.sql aplicou. A decisão aplicada sai da planilha: a coluna "Pode contatar?" mostra o resultado.
function recoveryWrite(workspaceId, evaluation, attempts, applied) {
  const done = new Set((applied || []).map(String)), notes = Object.assign({}, evaluation.notes), clear = [...evaluation.clear];
  for (const d of evaluation.decisions) {
    if (done.has(d.id)) { clear.push(d.id); notes[d.id] = 'Decisão aplicada.'; } else notes[d.id] = 'Decisão não aplicada: confira a linha e tente de novo.';
  }
  return recCore.decisionWrite(workspaceId, 'recovery', Object.assign({}, evaluation, { clear }), attempts, notes, RECOVERY_SHEET);
}

const recoveryFailure = (workspaceId, step, item, nowMs) => recCore.tenantFailure(RECOVERY_WHO, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { RECOVERY_LIMITS, RECOVERY_WHO, asksToStop, recoveryRules, draftProblem, recoveryPlan, recoverySituation, recoveryRow, evaluateRecovery, recoveryWrite, recoveryFailure };
}
