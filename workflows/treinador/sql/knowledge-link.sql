-- Liga cada sugestão ao seu pedido de aprovação (automação 9, D-083). $1: JSON [{workspace_id, suggestion_id, action_id}].
UPDATE knowledge_suggestions k SET action_id = a.id
  FROM jsonb_to_recordset($1::jsonb) AS x(workspace_id text, suggestion_id bigint, action_id bigint)
  JOIN external_actions a ON a.workspace_id = x.workspace_id AND a.id = x.action_id AND a.action_type = 'create_training' AND a.idempotency_key = 'training:' || x.suggestion_id
 WHERE k.workspace_id = x.workspace_id AND k.id = x.suggestion_id AND k.action_id IS NULL
RETURNING k.id AS suggestion_id;
