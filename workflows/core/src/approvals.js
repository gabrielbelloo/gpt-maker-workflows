// Fila de aprovação na planilha (D-009, D-056, D-070). Funções puras: testadas em tests/workflows/approvals.test.mjs
// e embutidas em GPTM | CORE | APROVACAO | LEITURA (src/mask.js, src/actions.js e src/sheets.js vêm antes).
//
// Uma decisão só vale se a linha inteira ainda for a que o sistema escreveu: quem aprova precisa ter visto
// exatamente o que será enviado. O envio usa sempre o pedido gravado no banco, nunca o texto da planilha.

const approvalParse = typeof parseDecisions === 'function' ? parseDecisions : require('./actions.js').parseDecisions;
const approvalSame = typeof sheetSame === 'function' ? sheetSame : require('./sheets.js').sheetSame;

const APPROVAL_TYPES = { send_message: 'Mensagem a cliente', create_training: 'Treinamento', crm_write: 'Escrita no CRM' };
const APPROVAL_CHECKED = ['codigo', 'criada_em', 'tipo', 'destino', 'conteudo', 'vence_em'];
const NOTE_CHANGED = 'A linha foi alterada e já foi restaurada. Confira o conteúdo e decida de novo.';
const NOTE_REPEATED = 'Havia linhas repetidas desta ação. Decida de novo nesta linha.';
const NOTE_LATE = 'Já decidida: esta mudança não tem efeito.';
const APPROVED_STATES = ['approved', 'executing', 'sending', 'executed', 'failed', 'uncertain'];

const apObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const apJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const apTrue = (v) => v === true || v === 't' || v === 'true';

function apDate(value) {
  const d = new Date(value);
  if (value === null || value === undefined || Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

const APPROVAL_CANCELLED = { customer_replied: 'o cliente respondeu', opportunity_closed: 'a oportunidade foi encerrada', opted_out: 'o cliente não quer contato',
  training_replaced: 'há um texto mais novo para a mesma pergunta', group_closed: 'a pergunta foi encerrada' };

function approvalStatus(a) {
  switch (a.status) {
    case 'pending_approval': return apTrue(a.overdue) ? 'Vencida' : 'Aguardando decisão';
    case 'approved': return `Aprovada por ${a.approved_by}`;
    case 'executing': case 'sending': return 'Enviando';
    case 'executed': return `Executada em ${apDate(a.executed_at)}`;
    case 'failed': return `Falhou, não foi feita: ${String(a.error || 'sem detalhe').slice(0, 150)}`;
    case 'uncertain': return 'Incerta: confira se foi feita';
    case 'rejected': return `Rejeitada por ${a.approved_by}`;
    case 'expired': return 'Vencida';
    case 'cancelled': return `Cancelada: ${APPROVAL_CANCELLED[a.error] || 'perdeu o sentido'}`;
    default: return String(a.status);
  }
}

// a: linha de approval-queue.sql. O conteúdo aparece inteiro: ninguém aprova um resumo.
function approvalRow(a) {
  const body = apJson(a.body);
  const message = a.action_type === 'send_message' && apObj(body) && typeof body.message === 'string' ? body.message : null;
  const training = a.action_type === 'create_training' && apObj(body) && typeof body.text === 'string' ? body.text : null;
  const who = a.contact_name || 'Contato sem nome';
  return {
    action_id: String(a.action_id), codigo: String(a.check), criada_em: apDate(a.created_at), tipo: APPROVAL_TYPES[a.action_type] || String(a.action_type),
    destino: a.action_type === 'send_message' ? `${who}${a.chat_tail ? ` (final ${a.chat_tail})` : ''}` : a.action_type === 'create_training' ? `Agente ${a.agent_name || 'sem nome'}` : '-',
    conteudo: message !== null ? message : training !== null ? training : JSON.stringify(body ?? null), vence_em: apDate(a.expires_at), situacao: approvalStatus(a),
  };
}

// sheetRows: linhas lidas da aba; actions: approval-queue.sql do mesmo cliente.
// Devolve as decisões válidas, os avisos por ação, as decisões a limpar e as linhas que saem da planilha.
function evaluateApprovals(workspaceId, sheetRows, actions) {
  const byId = new Map(actions.map((a) => [String(a.action_id), a]));
  const notes = {};
  const clear = [];
  const deleteKeys = [];
  const groups = new Map();
  for (const r of sheetRows || []) {
    const id = String(r.action_id ?? '').trim();
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(r);
  }
  const candidates = [];
  for (const [id, rows] of groups) {
    const a = byId.get(id);
    if (!a) {
      // Só sai da planilha a linha com a marca das nossas (o código): encerrada há mais de 30 dias ou ID adulterado.
      if (rows.every((r) => /^[a-f0-9]{8}$/i.test(String(r.codigo ?? '').trim()))) deleteKeys.push(id);
      continue;
    }
    const decided = rows.filter((r) => String(r.decisao ?? '').trim() !== '');
    if (a.status !== 'pending_approval') {
      const reject = decided.some((r) => /^REJEIT/i.test(String(r.decisao).trim()));
      const approve = decided.some((r) => /^APROV/i.test(String(r.decisao).trim()));
      if ((reject && APPROVED_STATES.includes(a.status)) || (approve && a.status === 'rejected')) notes[id] = NOTE_LATE;
      continue;
    }
    if (!decided.length) {
      const kept = rows.map((r) => String(r.aviso ?? '')).find((n) => n === NOTE_CHANGED || n === NOTE_REPEATED);
      if (kept) notes[id] = kept;
      continue;
    }
    if (rows.length > 1) { notes[id] = NOTE_REPEATED; clear.push(id); continue; }
    const expected = approvalRow(a);
    if (APPROVAL_CHECKED.some((k) => !approvalSame(rows[0][k], expected[k]))) { notes[id] = NOTE_CHANGED; clear.push(id); continue; }
    candidates.push(rows[0]);
  }
  const { decisions, problems } = approvalParse(candidates, workspaceId);
  for (const p of problems) {
    const row = candidates[Number(String(p.where).replace(/\D/g, '')) - 1];
    if (row) notes[String(row.action_id).trim()] = `Decisão não aplicada: ${p.error}`;
  }
  return { decisions, notes, clear, delete_keys: deleteKeys };
}

// Depois de aplicar: pedido de gravação da aba, com a situação atual do banco.
// applied: linhas de action-decide.sql ({action_id, workspace_id, ignored_reason}).
function approvalWrite(workspaceId, evaluation, actions, applied) {
  const notes = Object.assign({}, evaluation.notes);
  for (const r of applied || []) {
    if (r.workspace_id !== workspaceId || !r.ignored_reason) continue;
    const why = String(r.ignored_reason);
    if (why === 'expired') notes[String(r.action_id)] = 'Decisão não aplicada: o prazo venceu.';
    else if (!why.startsWith('not_pending')) notes[String(r.action_id)] = 'Decisão não aplicada: a linha não confere com o pedido.';
  }
  return {
    workspace_id: workspaceId, tab: 'approvals', mode: 'write', delete_duplicates: true, delete_keys: evaluation.delete_keys,
    rows: actions.map((a) => Object.assign(approvalRow(a), { aviso: notes[String(a.action_id)] || '' }, evaluation.clear.includes(String(a.action_id)) ? { _clear: ['decisao'] } : {})),
  };
}

if (typeof module !== 'undefined') {
  module.exports = { NOTE_CHANGED, NOTE_REPEATED, NOTE_LATE, apDate, approvalStatus, approvalRow, evaluateApprovals, approvalWrite };
}
