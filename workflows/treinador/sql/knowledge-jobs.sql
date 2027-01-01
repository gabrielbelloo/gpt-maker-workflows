-- Agenda as análises de IA da automação 9 (D-083). $1: só este workspace, ou vazio/NULL para todos; $2: máximo de grupos analisados por agente e semana.
-- Agrupar (knowledge_cluster, por agente): as perguntas que já estavam registradas quando os textos do agente foram lidos nesta semana, 30 por
-- rodada, até acabar. Análise que falhou só é tentada de novo depois da próxima leitura.
-- Analisar (knowledge_draft, por grupo): sem agrupamento em aberto para o agente, textos do agente lidos depois que o grupo voltou e todas as
-- fontes públicas lidas ao menos uma vez (senão faltaria resposta que existe). Os grupos mais perguntados primeiro.
WITH ag AS MATERIALIZED (
    SELECT t.workspace_id, a.agent_id, s.checked_at, c.config->'analysis'->'tasks' AS tasks,
           EXISTS (SELECT 1 FROM jsonb_path_query(c.config, '$.rules.knowledge_draft.sources[*]') AS x(src)
                    WHERE NOT EXISTS (SELECT 1 FROM knowledge_sources k WHERE k.workspace_id = t.workspace_id AND k.origin = x.src->>'url')) AS unread
      FROM tenants t
      JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
      JOIN agents a ON a.workspace_id = t.workspace_id AND a.role = 'analyzed'
      JOIN knowledge_sources s ON s.workspace_id = a.workspace_id AND s.origin = 'agent:' || a.agent_id AND NOT s.removed
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
       AND s.checked_at >= date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
), j AS MATERIALIZED (
    SELECT x.workspace_id, x.job_type, x.subject_id, x.created_at, x.status IN ('pending', 'running') OR (x.status = 'done' AND x.consumed_at IS NULL) AS open, x.status IN ('failed', 'skipped') AS failed
      FROM analysis_jobs x WHERE x.job_type IN ('knowledge_cluster', 'knowledge_draft') AND (NULLIF($1::text, '') IS NULL OR x.workspace_id = $1::text)
), cl AS (
    INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
    SELECT ag.workspace_id, 'knowledge_cluster', 'agent', ag.agent_id, ag.checked_at, now() FROM ag
     WHERE jsonb_typeof(ag.tasks->'knowledge_cluster') = 'object' AND COALESCE(ag.tasks->'knowledge_cluster'->>'enabled', 'true') <> 'false'
       AND EXISTS (SELECT 1 FROM knowledge_batch(ag.workspace_id, ag.agent_id, ag.checked_at))
       AND NOT EXISTS (SELECT 1 FROM j WHERE j.workspace_id = ag.workspace_id AND j.job_type = 'knowledge_cluster' AND j.subject_id = ag.agent_id
                          AND (j.open OR (j.failed AND j.created_at >= ag.checked_at)))
    ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO NOTHING
    RETURNING workspace_id, subject_id
), need AS (
    SELECT g.workspace_id, g.id, row_number() OVER (PARTITION BY g.workspace_id, g.agent_id ORDER BY q.times DESC, q.last DESC, g.id)
           + (SELECT count(*) FROM j JOIN question_groups d ON d.workspace_id = j.workspace_id AND d.id = j.subject_id::bigint
               WHERE j.workspace_id = g.workspace_id AND j.job_type = 'knowledge_draft' AND d.agent_id = g.agent_id
                 AND j.created_at >= date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') AS n
      FROM question_groups g
      JOIN ag ON ag.workspace_id = g.workspace_id AND ag.agent_id = g.agent_id AND NOT ag.unread AND ag.checked_at >= COALESCE(g.reopened_at, '-infinity')
      CROSS JOIN LATERAL (SELECT count(*) AS times, max(u.asked_at) AS last FROM unanswered_questions u WHERE u.workspace_id = g.workspace_id AND u.group_id = g.id AND u.purged_at IS NULL) q
     WHERE g.status = 'open' AND q.times > 0
       AND jsonb_typeof(ag.tasks->'knowledge_draft') = 'object' AND COALESCE(ag.tasks->'knowledge_draft'->>'enabled', 'true') <> 'false'
       AND NOT EXISTS (SELECT 1 FROM knowledge_suggestions k WHERE k.workspace_id = g.workspace_id AND k.group_id = g.id AND (g.reopened_at IS NULL OR k.created_at > g.reopened_at))
       AND NOT EXISTS (SELECT 1 FROM cl WHERE cl.workspace_id = g.workspace_id AND cl.subject_id = g.agent_id)
       AND NOT EXISTS (SELECT 1 FROM j WHERE j.workspace_id = g.workspace_id AND ((j.job_type = 'knowledge_cluster' AND j.subject_id = g.agent_id AND j.open)
                          OR (j.job_type = 'knowledge_draft' AND j.subject_id = g.id::text AND (j.open OR (j.failed AND j.created_at >= ag.checked_at)))))
), dr AS (
    INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
    SELECT workspace_id, 'knowledge_draft', 'question_group', id::text, now(), now() FROM need WHERE n <= $2::int
    ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO NOTHING
    RETURNING 1
)
SELECT (SELECT count(*) FROM cl) AS cluster_jobs, (SELECT count(*) FROM dr) AS draft_jobs;
