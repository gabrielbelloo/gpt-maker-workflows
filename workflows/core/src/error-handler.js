// Lógica do Error Workflow GPTM | CORE | ERROS | TRATAMENTO.
// Monta a linha de processing_failures a partir do item do Error Trigger (ou de quem
// chama o workflow como subworkflow), classificando a falha e mascarando dados pessoais.
// No n8n, src/mask.js é embutido antes deste arquivo.

const maskText = typeof maskPersonalData === 'function' ? maskPersonalData : require('./mask.js').maskPersonalData;

const TRANSIENT = /\b(timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|rate limit|too many requests|429|50[0-4])\b/i;
const WORKSPACE_TAG = /\bws=([A-Za-z0-9]{1,64})\b/;

function classify(message) {
  // Erros do cliente GPT Maker e da planilha trazem a classe explícita: "GPTMAKER_API <classe> <código> ...".
  const tagged = /^(?:GPTMAKER_API|SHEETS) (transient|permanent)\b/.exec(message || '');
  if (tagged) return tagged[1];
  return TRANSIENT.test(message || '') ? 'transient' : 'permanent';
}

function buildFailure(event) {
  const execution = (event && event.execution) || {};
  const trigger = (event && event.trigger) || {};
  const error = execution.error || trigger.error || {};
  const raw = String(error.message || error.description || 'erro sem mensagem');
  const tag = WORKSPACE_TAG.exec(raw);
  const workspace = (event && typeof event.workspace_id === 'string' && event.workspace_id) || (tag && tag[1]) || null;
  return {
    workflow: (event && event.workflow && event.workflow.name) || 'desconhecido',
    node: execution.lastNodeExecuted || (error.node && error.node.name) || null,
    error_class: classify(raw),
    error_message: maskText(raw).slice(0, 1000),
    input_ref: execution.id ? `execution:${execution.id}` : (trigger.mode ? `trigger:${trigger.mode}` : null),
    // Só referência: a gravação confere no cadastro e grava NULL se o cliente não existir.
    workspace_id: workspace,
  };
}

if (typeof module !== 'undefined') module.exports = { buildFailure, classify };
