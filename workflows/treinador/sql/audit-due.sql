-- Agentes a verificar nesta semana (automação 24, D-082). $1: só este workspace, ou vazio/NULL para todos; $2: máximo por execução.
-- A semana começa na segunda, 00h00 de Brasília: com o computador desligado, a verificação sai no próximo horário. Agente novo entra na hora.
-- Só clientes com a tarefa agent_audit ligada e agentes 'analyzed' (nunca o analista, o de laboratório ou os ignorados).
SELECT a.workspace_id, a.agent_id, a.name, now() AS read_at
  FROM tenants t
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  JOIN agents a ON a.workspace_id = t.workspace_id AND a.role = 'analyzed'
  LEFT JOIN agent_snapshots s ON s.workspace_id = a.workspace_id AND s.agent_id = a.agent_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
   AND jsonb_typeof(c.config->'analysis'->'tasks'->'agent_audit') = 'object' AND COALESCE(c.config->'analysis'->'tasks'->'agent_audit'->>'enabled', 'true') <> 'false'
   AND (s.checked_at IS NULL OR s.checked_at < date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
 ORDER BY s.checked_at NULLS FIRST, a.workspace_id, a.agent_id
 LIMIT $2::int;
