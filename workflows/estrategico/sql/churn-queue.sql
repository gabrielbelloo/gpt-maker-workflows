-- Casos de churn por cliente ativo (automação 21, D-080): aba "Retenção de clientes" e alertas.
-- $1: só este workspace, ou vazio/NULL para todos. Entram os ativos e os que uma pessoa decidiu nos últimos 30 dias, até 500 por
-- cliente (ativos e risco alto primeiro). Do telefone, só o final.
WITH k AS (
    SELECT c.*, row_number() OVER (PARTITION BY c.workspace_id ORDER BY c.status IN ('open', 'in_progress') DESC, c.severity = 'high' DESC, c.last_signal_at DESC, c.id DESC) AS n
      FROM cases c
     WHERE c.case_type = 'churn' AND c.purged_at IS NULL AND (NULLIF($1::text, '') IS NULL OR c.workspace_id = $1::text)
       AND (c.status IN ('open', 'in_progress') OR (c.status <> 'expired' AND c.decided_at > now() - interval '30 days'))
), q AS (
    SELECT k.workspace_id, jsonb_agg(jsonb_build_object('case_id', k.id, 'status', k.status, 'severity', k.severity, 'signals', to_jsonb(k.signals), 'topic', k.topic,
               'justification', k.justification, 'evidence', k.evidence, 'created_at', k.created_at, 'last_signal_at', k.last_signal_at, 'alerted_at', k.alerted_at,
               'decided_by', k.decided_by, 'agent_name', a.name,
               'contact', jsonb_build_object('name', o.name, 'tail', right(o.phone_e164, 4), 'channels', CASE WHEN h.chat_type IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(h.chat_type) END)) ORDER BY k.id) AS cases
      FROM k
      JOIN chats h ON h.workspace_id = k.workspace_id AND h.chat_id = k.chat_id
      LEFT JOIN contacts o ON o.workspace_id = h.workspace_id AND o.contact_id = h.contact_id
      LEFT JOIN agents a ON a.workspace_id = h.workspace_id AND a.agent_id = h.agent_id
     WHERE k.n <= 500
     GROUP BY k.workspace_id
)
SELECT t.workspace_id, COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet, COALESCE(q.cases, '[]'::jsonb) AS cases
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
