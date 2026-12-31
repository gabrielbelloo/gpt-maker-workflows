-- Análises de voz do cliente prontas e ainda não aproveitadas (automação 7, D-079).
-- $1: só este workspace, ou vazio/NULL para todos os clientes ativos; $2: máximo de análises por rodada.
-- messages: das mensagens citadas, só as do cliente e do período desta análise (depois da última análise pronta, até covered_until).
-- As anteriores vão à IA como contexto e já foram contadas; as posteriores ficam para a próxima.
SELECT j.id AS job_id, j.workspace_id, r.output,
       COALESCE((SELECT jsonb_object_agg(m.message_id, m.sent_at)
          FROM messages m
         WHERE m.workspace_id = j.workspace_id AND m.chat_id = j.subject_id AND m.role = 'user' AND m.sent_at <= j.covered_until
           AND m.sent_at > COALESCE((SELECT max(d.covered_until) FROM analysis_jobs d
                                      WHERE d.workspace_id = j.workspace_id AND d.job_type = j.job_type AND d.subject_type = j.subject_type AND d.subject_id = j.subject_id
                                        AND d.status = 'done' AND d.covered_until < j.covered_until), '-infinity')
           AND m.message_id IN (SELECT e #>> '{}' FROM jsonb_path_query(r.output, '$.items[*].evidence[*].message_id') AS e)), '{}'::jsonb) AS messages
  FROM analysis_jobs j
  JOIN tenants t ON t.workspace_id = j.workspace_id AND t.status = 'active'
  JOIN tenant_configs c ON c.workspace_id = j.workspace_id AND c.active
  LEFT JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
 WHERE j.job_type = 'voc' AND j.subject_type = 'chat' AND j.status = 'done' AND j.consumed_at IS NULL
   AND (NULLIF($1::text, '') IS NULL OR j.workspace_id = $1::text)
 ORDER BY j.finished_at, j.id
 LIMIT $2::int;
