-- Fecha ações. $1: JSON [{action_id, outcome ('executed'|'failed'|'uncertain'|'cancelled'), result, error}] de src/actions.js
-- (executionOutcome). Fecha ação 'executing'/'sending' e também a que action-expire marcou 'uncertain' por trava
-- vencida durante a chamada (o resultado que chegou depois vale mais que a dúvida). Qualquer outra situação não
-- muda nada (gravar de novo é inofensivo) e o pedido volta em problems como 'not_recorded'.
-- 'cancelled' (o cliente respondeu, visto na conferência antes do envio) só fecha ação que ainda não começou a enviar.
WITH o AS (
    SELECT DISTINCT ON (action_id) action_id, outcome, result, error
    FROM (SELECT (v->>'action_id')::bigint AS action_id, v->>'outcome' AS outcome, v->'result' AS result, left(v->>'error', 500) AS error
          FROM jsonb_array_elements($1::jsonb) AS e(v)
          WHERE v->>'outcome' IN ('executed', 'failed', 'uncertain', 'cancelled')) x
    ORDER BY action_id
), upd AS (
    UPDATE external_actions a
       SET status = o.outcome, result = o.result, error = o.error, locked_until = NULL, claim_token = NULL, updated_at = now(),
           executed_at = CASE WHEN o.outcome = 'executed' THEN now() END
      FROM o
     WHERE a.id = o.action_id
       AND (a.status = 'executing' OR (a.status = 'sending' AND o.outcome <> 'cancelled') OR (a.status = 'uncertain' AND a.error LIKE 'lock_expired:%' AND o.outcome NOT IN ('uncertain', 'cancelled')))
    RETURNING a.id, a.workspace_id, a.action_type, a.status, a.error
), missed AS (
    SELECT o.action_id, x.workspace_id, x.action_type, x.status FROM o
    LEFT JOIN external_actions x ON x.id = o.action_id
    WHERE NOT EXISTS (SELECT 1 FROM upd u WHERE u.id = o.action_id)
)
SELECT (SELECT count(*) FROM upd) AS closed,
       (SELECT count(*) FROM upd WHERE status = 'executed') AS executed,
       (SELECT count(*) FROM upd WHERE status = 'failed') AS failed,
       (SELECT count(*) FROM upd WHERE status = 'uncertain') AS uncertain,
       (SELECT count(*) FROM missed) AS not_recorded,
       COALESCE((SELECT jsonb_agg(p ORDER BY p->>'action_id') FROM (
            SELECT jsonb_build_object('action_id', id, 'workspace_id', workspace_id, 'action_type', action_type, 'outcome', status, 'error', error) AS p
              FROM upd WHERE status IN ('failed', 'uncertain')
            UNION ALL
            SELECT jsonb_build_object('action_id', action_id, 'workspace_id', workspace_id, 'action_type', action_type, 'outcome', 'not_recorded',
                                      'error', 'desfecho não gravado: ação em ' || COALESCE(status, 'inexistente'))
              FROM missed) q), '[]'::jsonb) AS problems,
       (SELECT count(*) FROM upd WHERE status = 'cancelled') AS cancelled;
