-- Análises de agentes prontas e ainda não aplicadas (automação 24, D-082). $1: só este workspace, ou vazio/NULL para todos.
-- fresh: a análise leu o texto atual do agente. Se ele já mudou, há outra análise a caminho e esta é só dada como lida.
SELECT j.workspace_id, j.id AS job_id, j.subject_id AS agent_id, j.result_run_id AS run_id, j.covered_until AS read_at, j.covered_until >= s.changed_at AS fresh,
       r.output, s.items, s.coverage,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('fingerprint', k.fingerprint, 'evidence', k.evidence) ORDER BY k.id)
                   FROM audit_recommendations k WHERE k.workspace_id = j.workspace_id AND k.agent_id = j.subject_id AND k.source = 'ai'), '[]'::jsonb) AS known,
       COALESCE((SELECT jsonb_agg(k.fingerprint)
                   FROM audit_recommendations k WHERE k.workspace_id = j.workspace_id AND k.agent_id = j.subject_id AND k.source = 'rule' AND k.status <> 'gone'), '[]'::jsonb) AS rules
  FROM analysis_jobs j
  JOIN tenants t ON t.workspace_id = j.workspace_id AND t.status = 'active'
  JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
  JOIN agent_snapshots s ON s.workspace_id = j.workspace_id AND s.agent_id = j.subject_id
 WHERE j.job_type = 'agent_audit' AND j.subject_type = 'agent' AND j.status = 'done' AND j.consumed_at IS NULL
   AND (NULLIF($1::text, '') IS NULL OR j.workspace_id = $1::text)
 ORDER BY j.id
 LIMIT 50;
