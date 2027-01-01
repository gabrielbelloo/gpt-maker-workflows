-- Avisos "não soube responder" ainda não registrados (automação 9, D-083). $1: só este workspace, ou vazio/NULL para todos.
-- Só clientes com a tarefa knowledge_cluster ligada e agentes 'analyzed'; nunca tráfego sintético, canais excluídos ou laboratório.
-- Os dos últimos 90 dias: ligar a automação depois do webhook não perde o que já chegou.
SELECT e.workspace_id, e.id AS event_id, a.agent_id, e.payload->>'question' AS question
  FROM inbound_events e
  JOIN tenants t ON t.workspace_id = e.workspace_id AND t.status = 'active'
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  JOIN agents a ON a.workspace_id = e.workspace_id AND a.role = 'analyzed' AND a.agent_id = COALESCE(NULLIF(e.payload->>'assistantId', ''), e.payload->>'agentId')
  LEFT JOIN chats h ON h.workspace_id = e.workspace_id AND h.context_id = e.payload->>'contextId'
 WHERE e.event_type = 'onLackKnowLedge' AND e.status = 'processed' AND e.purged_at IS NULL AND e.received_at > now() - interval '90 days'
   AND (NULLIF($1::text, '') IS NULL OR e.workspace_id = $1::text)
   AND jsonb_typeof(c.config->'analysis'->'tasks'->'knowledge_cluster') = 'object' AND COALESCE(c.config->'analysis'->'tasks'->'knowledge_cluster'->>'enabled', 'true') <> 'false'
   AND h.is_synthetic IS NOT TRUE
   AND NOT COALESCE(COALESCE(h.chat_type, e.payload->>'channel') IN (SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_chat_types', '[]'))), false)
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_context_prefixes', '[]')) AS p(x) WHERE starts_with(e.payload->>'contextId', p.x))
   AND NOT EXISTS (SELECT 1 FROM unanswered_questions q WHERE q.workspace_id = e.workspace_id AND q.event_id = e.id)
 ORDER BY e.id
 LIMIT 1000;
