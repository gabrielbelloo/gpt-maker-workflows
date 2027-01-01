-- Análises da automação 9 prontas e ainda não aplicadas (D-083). $1: só este workspace, ou vazio/NULL para todos.
-- Agrupamento: batch são as perguntas enviadas; groups, os grupos que o agente já tem. Rascunho: texts, de onde veio cada trecho.
SELECT j.workspace_id, j.id AS job_id, j.job_type, j.subject_id, j.result_run_id AS run_id, r.output,
       CASE WHEN j.job_type = 'knowledge_cluster' THEN
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.question_id, 'question', b.question) ORDER BY b.question_id), '[]'::jsonb) FROM knowledge_batch(j.workspace_id, j.subject_id, j.covered_until) b) END AS batch,
       CASE WHEN j.job_type = 'knowledge_cluster' THEN
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', g.id, 'label', g.label)), '[]'::jsonb) FROM question_groups g WHERE g.workspace_id = j.workspace_id AND g.agent_id = j.subject_id) END AS groups,
       CASE WHEN j.job_type = 'knowledge_draft' THEN
         (SELECT COALESCE(jsonb_object_agg(k.ref, jsonb_build_object('title', k.title, 'own', k.origin LIKE 'agent:%')), '{}'::jsonb)
            FROM knowledge_texts k JOIN question_groups g ON g.workspace_id = k.workspace_id AND g.id = j.subject_id::bigint
           WHERE k.workspace_id = j.workspace_id AND (k.origin = 'agent:' || g.agent_id OR k.origin NOT LIKE 'agent:%')) END AS texts
  FROM analysis_jobs j
  JOIN tenants t ON t.workspace_id = j.workspace_id AND t.status = 'active'
  JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
 WHERE j.job_type IN ('knowledge_cluster', 'knowledge_draft') AND j.status = 'done' AND j.consumed_at IS NULL
   AND (NULLIF($1::text, '') IS NULL OR j.workspace_id = $1::text)
 ORDER BY j.id
 LIMIT 50;
