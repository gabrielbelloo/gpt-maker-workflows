-- Clientes ativos e agentes a ler. $1: só este workspace, ou vazio (todos).
-- Agente que a sincronização não vê há 3 dias foi apagado no GPT Maker (a API responde 400): não é lido.
SELECT t.workspace_id, c.config->'rules'->'credits' AS credit_rules, (c.config->'rules'->>'history_import_days') AS history_import_days,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('agent_id', a.agent_id, 'last_fetched_day',
                          (SELECT to_char(max(u.fetched_at) AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') FROM daily_credit_usages u
                            WHERE u.workspace_id = a.workspace_id AND u.agent_id = a.agent_id)) ORDER BY a.agent_id)
                   FROM agents a WHERE a.workspace_id = t.workspace_id AND a.synced_at > now() - interval '3 days'), '[]'::jsonb) AS agents
  FROM tenants t LEFT JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1)
 ORDER BY t.workspace_id;
