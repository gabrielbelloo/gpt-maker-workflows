-- Última semana completa (segunda a domingo, horário de Brasília) por cliente ativo, para o resumo semanal (automação 4, D-076).
-- $1: só este workspace, ou vazio/NULL para todos. O caso conta na semana em que o atendimento terminou.
WITH w AS (
    SELECT date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AS ends
), b AS (
    SELECT ends - interval '7 days' AS starts, (ends - interval '14 days') AT TIME ZONE 'America/Sao_Paulo' AS previous_at,
           (ends - interval '7 days') AT TIME ZONE 'America/Sao_Paulo' AS from_at, ends AT TIME ZONE 'America/Sao_Paulo' AS to_at FROM w
), a AS (
    SELECT i.workspace_id, i.interaction_id, i.resolved_at >= b.from_at AS this_week
      FROM b, interactions i
     WHERE i.resolved_at >= b.previous_at AND i.resolved_at < b.to_at AND (NULLIF($1::text, '') IS NULL OR i.workspace_id = $1::text)
       AND EXISTS (SELECT 1 FROM analysis_jobs j WHERE j.workspace_id = i.workspace_id AND j.job_type = 'unresolved' AND j.subject_type = 'interaction'
                      AND j.subject_id = i.interaction_id AND j.status = 'done')
), s AS (
    SELECT a.workspace_id, count(*) FILTER (WHERE a.this_week) AS analyzed, count(*) FILTER (WHERE NOT a.this_week) AS previous_analyzed,
           count(c.id) FILTER (WHERE NOT a.this_week) AS previous_cases,
           jsonb_agg(jsonb_build_object('severity', c.severity, 'status', c.status, 'signals', to_jsonb(c.signals), 'topic', c.topic) ORDER BY c.id) FILTER (WHERE a.this_week AND c.id IS NOT NULL) AS cases
      FROM a LEFT JOIN cases c ON c.workspace_id = a.workspace_id AND c.case_type = 'unresolved' AND c.subject_id = a.interaction_id
     GROUP BY a.workspace_id
)
SELECT t.workspace_id, to_char(b.starts, 'YYYY-MM-DD') AS week_start, to_char(b.starts + interval '6 days', 'YYYY-MM-DD') AS week_end,
       COALESCE(s.analyzed, 0) AS analyzed, COALESCE(s.previous_analyzed, 0) AS previous_analyzed, COALESCE(s.previous_cases, 0) AS previous_cases, COALESCE(s.cases, '[]'::jsonb) AS cases
  FROM b, tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active AND COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> ''
  LEFT JOIN s ON s.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
