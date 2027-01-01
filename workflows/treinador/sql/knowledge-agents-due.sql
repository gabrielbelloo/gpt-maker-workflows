-- Agentes cujos textos precisam ser relidos (automação 9, D-083): os que têm pergunta sem grupo ou grupo à espera de análise, uma vez por
-- semana (a partir de segunda, 00h00 de Brasília) ou quando um grupo voltou depois da última leitura. $1: só este workspace, ou vazio/NULL.
SELECT a.workspace_id, a.agent_id, a.name, now() AS read_at
  FROM tenants t
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  JOIN agents a ON a.workspace_id = t.workspace_id AND a.role = 'analyzed'
  LEFT JOIN knowledge_sources s ON s.workspace_id = a.workspace_id AND s.origin = 'agent:' || a.agent_id
  CROSS JOIN LATERAL (
    SELECT count(*) AS waiting, max(g.reopened_at) AS reopened_at FROM question_groups g
     WHERE g.workspace_id = a.workspace_id AND g.agent_id = a.agent_id AND g.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM knowledge_suggestions k WHERE k.workspace_id = g.workspace_id AND k.group_id = g.id AND (g.reopened_at IS NULL OR k.created_at > g.reopened_at))) w
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
   AND jsonb_typeof(c.config->'analysis'->'tasks'->'knowledge_cluster') = 'object' AND COALESCE(c.config->'analysis'->'tasks'->'knowledge_cluster'->>'enabled', 'true') <> 'false'
   AND (w.waiting > 0 OR EXISTS (SELECT 1 FROM unanswered_questions q WHERE q.workspace_id = a.workspace_id AND q.agent_id = a.agent_id
                                    AND q.group_id IS NULL AND q.purged_at IS NULL AND q.question_norm <> ''))
   AND (s.checked_at IS NULL OR s.checked_at < w.reopened_at
     OR s.checked_at < date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
 ORDER BY s.checked_at NULLS FIRST, a.workspace_id, a.agent_id
 LIMIT 30;
