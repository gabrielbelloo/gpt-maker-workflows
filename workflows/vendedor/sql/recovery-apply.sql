-- Grava a avaliação de um rascunho e, se for o caso, o pedido de envio e o pedido de não contato, tudo na mesma transação
-- (automação 2, D-075). $1: workspace; $2: retomada; $3: JSON de recoveryPlan ({status, reason, message, opt_out, action}).
-- O pedido nasce aguardando aprovação e com cancel_if_customer_after: perde o valor se o cliente escrever. Repetir não muda nada.
WITH r AS (
    SELECT r.*, o.chat_id, $3::jsonb AS x FROM recovery_attempts r JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id
     WHERE r.workspace_id = $1::text AND r.id = $2::bigint AND r.status = 'drafting'
       FOR UPDATE OF r
), a AS (
    INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, summary, requires_approval, status, expires_at, cancel_if_customer_after)
    SELECT r.workspace_id, 'send_message', r.x->'action'->>'source', r.x->'action'->>'idempotency_key', r.x->'action'->'payload',
           encode(sha256(convert_to((r.x->'action'->'payload')::text, 'UTF8')), 'hex'), left(r.x->'action'->>'summary', 500), true, 'pending_approval',
           now() + make_interval(mins => LEAST(GREATEST((r.x->'action'->>'expires_minutes')::int, 5), 43200)), r.baseline_at
      FROM r WHERE r.x->>'status' = 'proposed'
    RETURNING id
), s AS (
    INSERT INTO contact_opt_outs (workspace_id, chat_id, source, evidence_message_id, evidence_quote, created_by)
    SELECT r.workspace_id, r.chat_id, 'customer', r.x->'opt_out'->>'message_id', r.x->'opt_out'->>'quote', r.x->'opt_out'->>'by'
      FROM r WHERE jsonb_typeof(r.x->'opt_out') = 'object'
    ON CONFLICT (workspace_id, chat_id) WHERE revoked_at IS NULL DO NOTHING
    RETURNING 1
), u AS (
    UPDATE recovery_attempts t SET status = r.x->>'status', reason = r.x->>'reason', message = r.x->>'message', action_id = (SELECT id FROM a), updated_at = now()
      FROM r WHERE t.workspace_id = r.workspace_id AND t.id = r.id
    RETURNING t.workspace_id, t.job_id, t.status, r.chat_id
), j AS (
    UPDATE analysis_jobs j SET consumed_at = now(), updated_at = now() FROM u
     WHERE j.workspace_id = u.workspace_id AND j.job_type = 'recovery_draft' AND j.subject_type = 'chat' AND j.subject_id = u.chat_id AND j.id >= u.job_id AND j.consumed_at IS NULL
    RETURNING 1
)
SELECT (SELECT count(*) FROM u) AS evaluated, (SELECT count(*) FROM a) AS proposed, (SELECT count(*) FROM s) AS opted_out, (SELECT status FROM u) AS status;
