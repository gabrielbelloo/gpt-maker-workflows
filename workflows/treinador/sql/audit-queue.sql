-- O que as abas "Auditoria de agentes" e "Agentes verificados" mostram, por cliente ativo (automação 24, D-082).
-- $1: só este workspace, ou vazio/NULL para todos. Entram as abertas e as decididas ou sumidas nos últimos 30 dias, até 500 por cliente
-- (abertas e prioridade alta primeiro).
WITH r AS (
    SELECT r.*, a.name AS agent_name, s.checked_at,
           row_number() OVER (PARTITION BY r.workspace_id ORDER BY r.status = 'open' DESC, array_position(ARRAY['high', 'medium', 'low'], r.priority), r.id) AS n
      FROM audit_recommendations r
      JOIN agents a ON a.workspace_id = r.workspace_id AND a.agent_id = r.agent_id AND a.role = 'analyzed'
      LEFT JOIN agent_snapshots s ON s.workspace_id = r.workspace_id AND s.agent_id = r.agent_id
     WHERE (NULLIF($1::text, '') IS NULL OR r.workspace_id = $1::text)
       AND (r.status = 'open' OR COALESCE(r.closed_at, r.decided_at) > now() - interval '30 days')
), list AS (
    SELECT workspace_id, jsonb_agg(jsonb_build_object('id', id, 'agent_name', agent_name, 'source', source, 'kind', kind, 'priority', priority, 'finding', finding, 'recommendation', recommendation,
               'evidence', evidence, 'status', status, 'decided_by', decided_by, 'reopened_at', reopened_at, 'closed_at', closed_at, 'first_seen_at', first_seen_at, 'checked_at', checked_at)
               ORDER BY agent_name, array_position(ARRAY['high', 'medium', 'low'], priority), id) AS recommendations
      FROM r WHERE n <= 500 GROUP BY workspace_id
), seen AS (
    SELECT s.workspace_id, jsonb_agg(jsonb_build_object('agent_id', s.agent_id, 'name', a.name, 'active', a.api_status IS DISTINCT FROM 'INACTIVE', 'removed', s.removed, 'checked_at', s.checked_at,
               'changed_at', s.changed_at, 'coverage', s.coverage, 'ai', j.status, 'ai_at', j.finished_at, 'high', o.high, 'open', o.total) ORDER BY a.name, s.agent_id) AS agents
      FROM agent_snapshots s
      JOIN agents a ON a.workspace_id = s.workspace_id AND a.agent_id = s.agent_id AND a.role = 'analyzed'
      LEFT JOIN LATERAL (SELECT x.status, x.finished_at FROM analysis_jobs x WHERE x.workspace_id = s.workspace_id AND x.job_type = 'agent_audit' AND x.subject_type = 'agent'
                            AND x.subject_id = s.agent_id AND x.covered_until >= s.changed_at ORDER BY x.id DESC LIMIT 1) j ON true
      CROSS JOIN LATERAL (SELECT count(*) AS total, count(*) FILTER (WHERE q.priority = 'high') AS high FROM audit_recommendations q
                            WHERE q.workspace_id = s.workspace_id AND q.agent_id = s.agent_id AND q.status = 'open') o
     WHERE (NULLIF($1::text, '') IS NULL OR s.workspace_id = $1::text)
     GROUP BY s.workspace_id
)
SELECT t.workspace_id, COALESCE(c.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet, COALESCE(list.recommendations, '[]'::jsonb) AS recommendations, COALESCE(seen.agents, '[]'::jsonb) AS agents
  FROM tenants t
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  LEFT JOIN list ON list.workspace_id = t.workspace_id
  LEFT JOIN seen ON seen.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
