-- O que a aba "Perguntas sem resposta" mostra, por cliente ativo (automação 9, D-083). $1: só este workspace, ou vazio/NULL para todos.
-- Entram os grupos abertos e os encerrados nos últimos 30 dias, até 500 por cliente (abertos e mais perguntados primeiro).
-- Conversas: contadas no evento bruto, pelo contextId; passados 12 meses, saem junto com ele.
WITH q AS (
    SELECT u.workspace_id, u.group_id, count(*) AS times, count(DISTINCT e.payload->>'contextId') AS chats, max(u.asked_at) AS last_at,
           (array_agg(DISTINCT u.question) FILTER (WHERE u.question IS NOT NULL))[1:3] AS examples
      FROM unanswered_questions u LEFT JOIN inbound_events e ON e.workspace_id = u.workspace_id AND e.id = u.event_id
     WHERE u.group_id IS NOT NULL AND (NULLIF($1::text, '') IS NULL OR u.workspace_id = $1::text)
     GROUP BY u.workspace_id, u.group_id
), g AS (
    SELECT g.*, a.name AS agent_name, COALESCE(s.removed, false) AS agent_removed, q.times, q.chats, q.last_at, q.examples,
           k.author, k.cause, k.explanation, k.draft_text, k.sources, k.creates_training, x.id AS action_id, x.status AS action_status, x.executed_at, x.error AS action_error,
           g.status = 'open' AND (k.id IS NULL OR COALESCE(k.created_at <= g.reopened_at, false)) AS waiting,
           row_number() OVER (PARTITION BY g.workspace_id ORDER BY g.status = 'open' DESC, q.times DESC, g.id) AS n
      FROM question_groups g
      JOIN agents a ON a.workspace_id = g.workspace_id AND a.agent_id = g.agent_id AND a.role = 'analyzed'
      JOIN q ON q.workspace_id = g.workspace_id AND q.group_id = g.id
      LEFT JOIN knowledge_sources s ON s.workspace_id = g.workspace_id AND s.origin = 'agent:' || g.agent_id
      LEFT JOIN LATERAL (SELECT * FROM knowledge_suggestions z WHERE z.workspace_id = g.workspace_id AND z.group_id = g.id ORDER BY z.id DESC LIMIT 1) k ON true
      LEFT JOIN external_actions x ON x.workspace_id = k.workspace_id AND x.id = k.action_id
     WHERE g.status = 'open' OR g.decided_at > now() - interval '30 days'
), list AS (
    SELECT workspace_id, jsonb_agg(jsonb_build_object('id', id, 'agent_name', agent_name, 'agent_removed', agent_removed, 'label', label, 'status', status, 'decided_by', decided_by, 'decided_at', decided_at,
               'reopened_at', reopened_at, 'created_at', created_at, 'times', times, 'chats', chats, 'last_at', last_at, 'examples', to_jsonb(examples), 'waiting', waiting, 'author', author, 'cause', cause,
               'explanation', explanation, 'draft_text', draft_text, 'sources', COALESCE(sources, '[]'::jsonb), 'creates_training', creates_training, 'action_id', action_id, 'action_status', action_status,
               'executed_at', executed_at, 'action_error', action_error) ORDER BY n) AS groups
      FROM g WHERE n <= 500 GROUP BY workspace_id
)
SELECT t.workspace_id, COALESCE(c.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet, COALESCE(list.groups, '[]'::jsonb) AS groups
  FROM tenants t
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  LEFT JOIN list ON list.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
