-- Cria ações externas uma única vez (chave de idempotência por cliente). $1: JSON [{workspace_id, action_type,
-- source, idempotency_key, payload, summary, requires_approval, expires_minutes}] montado por src/actions.js.
-- Alerta interno nasce aprovado pela política (D-007), salvo acima do limite por hora do cliente
-- (alerts.max_per_hour, padrão 20) → suppressed. O resto nasce pending_approval. Só clientes ativos.
-- Devolve, na ordem de entrada, o id e o status (novo ou já existente) de cada pedido.
WITH raw AS (
    SELECT e.ord, e.v FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS e(v, ord)
), i AS (
    SELECT ord, v->>'workspace_id' AS ws, v->>'action_type' AS action_type, v->>'source' AS source,
           v->>'idempotency_key' AS ikey, v->'payload' AS payload, left(v->>'summary', 500) AS summary,
           (v->>'action_type') <> 'alert' OR COALESCE((v->>'requires_approval')::boolean, false) AS requires_approval,
           LEAST(GREATEST(COALESCE((v->>'expires_minutes')::int, 10080), 5), 43200) AS expires_minutes
    FROM raw
), ok AS (
    SELECT DISTINCT ON (i.ws, i.ikey) i.*,
           LEAST(GREATEST(COALESCE((c.config->'alerts'->>'max_per_hour')::int, 20), 1), 200) AS cap
    FROM i
    JOIN tenants t ON t.workspace_id = i.ws AND t.status = 'active'
    LEFT JOIN tenant_configs c ON c.workspace_id = i.ws AND c.active
    WHERE NOT EXISTS (SELECT 1 FROM external_actions x WHERE x.workspace_id = i.ws AND x.idempotency_key = i.ikey)
    ORDER BY i.ws, i.ikey, i.ord
), ranked AS (
    SELECT ok.*,
           CASE WHEN NOT requires_approval THEN
               (SELECT count(*) FROM external_actions x
                 WHERE x.workspace_id = ok.ws AND x.action_type = 'alert' AND x.status <> 'suppressed'
                   AND x.created_at > now() - interval '1 hour')
               + row_number() OVER (PARTITION BY ws, requires_approval ORDER BY ord)
           ELSE 0 END AS alert_n
    FROM ok
), ins AS (
    INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, summary,
                                  requires_approval, status, approved_by, approved_at, error, expires_at)
    SELECT ws, action_type, source, ikey, payload, encode(sha256(convert_to(payload::text, 'UTF8')), 'hex'), summary,
           requires_approval,
           CASE WHEN requires_approval THEN 'pending_approval' WHEN alert_n > cap THEN 'suppressed' ELSE 'approved' END,
           CASE WHEN NOT requires_approval AND alert_n <= cap THEN 'policy:alert' END,
           CASE WHEN NOT requires_approval AND alert_n <= cap THEN now() END,
           CASE WHEN NOT requires_approval AND alert_n > cap THEN 'rate_limited: limite de alertas por hora' END,
           now() + make_interval(mins => expires_minutes)
    FROM ranked
    ORDER BY ord
    ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
    RETURNING id, workspace_id, idempotency_key, status
)
SELECT i.ord, i.ws AS workspace_id, i.ikey AS idempotency_key, COALESCE(ins.id, x.id) AS action_id,
       COALESCE(ins.status, x.status) AS status,
       ins.id IS NOT NULL AND i.ord = (SELECT min(i2.ord) FROM i i2 WHERE i2.ws = i.ws AND i2.ikey = i.ikey) AS created
FROM i
LEFT JOIN ins ON ins.workspace_id = i.ws AND ins.idempotency_key = i.ikey
LEFT JOIN external_actions x ON x.workspace_id = i.ws AND x.idempotency_key = i.ikey
ORDER BY i.ord;
