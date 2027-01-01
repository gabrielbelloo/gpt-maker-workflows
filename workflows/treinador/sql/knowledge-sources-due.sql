-- Fontes públicas a reler nesta semana (automação 9, D-083). $1: só este workspace, ou vazio/NULL para todos.
-- Vêm de config.rules.knowledge_draft.sources: [{"name", "url", "exclude": ["/en", ...]}]; cada cliente tem as suas.
SELECT t.workspace_id, x.s->>'url' AS url, x.s->>'name' AS name, COALESCE(x.s->'exclude', '[]'::jsonb) AS exclude, now() AS read_at
  FROM tenants t
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
 CROSS JOIN LATERAL jsonb_path_query(c.config, '$.rules.knowledge_draft.sources[*]') AS x(s)
  LEFT JOIN knowledge_sources k ON k.workspace_id = t.workspace_id AND k.origin = x.s->>'url'
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
   AND jsonb_typeof(c.config->'analysis'->'tasks'->'knowledge_draft') = 'object' AND COALESCE(c.config->'analysis'->'tasks'->'knowledge_draft'->>'enabled', 'true') <> 'false'
   AND (k.checked_at IS NULL OR k.checked_at < date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
 ORDER BY t.workspace_id, url
 LIMIT 20;
