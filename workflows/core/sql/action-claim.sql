-- Reivindica até $1 ações aprovadas e no prazo, de clientes ativos ($2: só este workspace, ou vazio/NULL para todos;
-- usado pelos testes). SKIP LOCKED: execuções sobrepostas nunca pegam a mesma ação. Cada reivindicação ganha um
-- claim_token novo, que o cliente CORE exige ao marcar 'sending' antes do HTTP.
WITH c AS (
    SELECT a.id
    FROM external_actions a
    JOIN tenants t ON t.workspace_id = a.workspace_id AND t.status = 'active'
    WHERE a.status = 'approved' AND a.expires_at > now() AND (NULLIF($2::text, '') IS NULL OR a.workspace_id = $2::text)
    ORDER BY a.created_at, a.id
    LIMIT $1
    FOR UPDATE OF a SKIP LOCKED
)
UPDATE external_actions a
   SET status = 'executing', attempts = a.attempts + 1, locked_until = now() + interval '10 minutes', updated_at = now(),
       claim_token = gen_random_uuid()::text
  FROM c
 WHERE a.id = c.id
RETURNING a.id AS action_id, a.workspace_id, a.action_type, a.source, a.claim_token, a.cancel_if_customer_after, split_part(a.payload->>'path', '/', 4) AS chat_id;
