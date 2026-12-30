-- Análises de intenção prontas e ainda não aproveitadas, da mais antiga para a mais nova (automação 1, D-073).
-- $1: só este workspace, ou vazio/NULL para todos os clientes ativos; $2: máximo de análises por rodada.
SELECT j.id AS job_id, j.workspace_id, r.output, c.config->'rules'->'intent' AS rules
  FROM analysis_jobs j
  JOIN tenants t ON t.workspace_id = j.workspace_id AND t.status = 'active'
  JOIN tenant_configs c ON c.workspace_id = j.workspace_id AND c.active
  LEFT JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
 WHERE j.job_type = 'intent' AND j.subject_type = 'chat' AND j.status = 'done' AND j.consumed_at IS NULL
   AND (NULLIF($1::text, '') IS NULL OR j.workspace_id = $1::text)
 ORDER BY j.finished_at, j.id
 LIMIT $2::int;
