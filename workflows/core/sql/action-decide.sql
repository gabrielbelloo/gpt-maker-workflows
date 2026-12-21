-- Aplica decisões humanas (aprovar/rejeitar) lidas da fila de aprovação. $1: JSON [{workspace_id, action_id,
-- check, decision ('approve'|'reject'), approver, note}] validado por src/actions.js (parseDecisions).
-- Só muda ação pendente, não vencida, do mesmo cliente e com o código de conferência igual ao início do
-- payload_hash (a linha da planilha corresponde mesmo àquele pedido). Decisão repetida não muda nada.
-- Duas decisões para a mesma ação: vale a rejeição. Responsável começando com 'policy:' é recusado.
WITH d AS (
    SELECT DISTINCT ON (ws, action_id) * FROM (
        SELECT (v->>'action_id')::bigint AS action_id, v->>'workspace_id' AS ws, lower(v->>'check') AS chk,
               v->>'decision' AS decision, left(v->>'approver', 100) AS approver, left(v->>'note', 500) AS note
        FROM jsonb_array_elements($1::jsonb) AS e(v)
        WHERE v->>'decision' IN ('approve', 'reject') AND COALESCE(v->>'approver', '') !~* '^\s*policy:' AND btrim(COALESCE(v->>'approver', '')) <> '') x
    ORDER BY ws, action_id, (decision = 'reject') DESC
), upd AS (
    UPDATE external_actions a
       SET status = CASE WHEN d.decision = 'approve' THEN 'approved' ELSE 'rejected' END,
           approved_by = d.approver, approved_at = now(), decision_note = d.note, updated_at = now()
      FROM d
     WHERE a.id = d.action_id AND a.workspace_id = d.ws AND a.status = 'pending_approval'
       AND a.expires_at > now() AND left(a.payload_hash, 8) = d.chk
    RETURNING a.id, a.status
)
SELECT d.action_id, d.ws AS workspace_id, d.decision, u.status AS applied_status,
       CASE WHEN u.id IS NOT NULL THEN NULL
            WHEN a.id IS NULL THEN 'not_found'
            WHEN left(a.payload_hash, 8) <> d.chk THEN 'check_mismatch'
            WHEN a.status <> 'pending_approval' THEN 'not_pending:' || a.status
            WHEN a.expires_at <= now() THEN 'expired'
            ELSE 'not_applied' END AS ignored_reason
FROM d
LEFT JOIN upd u ON u.id = d.action_id
LEFT JOIN external_actions a ON a.id = d.action_id AND a.workspace_id = d.ws
ORDER BY d.action_id;
