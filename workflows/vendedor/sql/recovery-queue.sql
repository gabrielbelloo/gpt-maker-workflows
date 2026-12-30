-- Retomadas por cliente ativo, para a aba "Recuperação" (automação 2, D-075). $1: só este workspace, ou vazio/NULL para todos.
-- Entram as dos últimos 30 dias, até 300 por cliente (as mais novas). Do telefone, só o final.
-- number: ordem entre as mensagens da mesma oportunidade, sem contar as canceladas nem as vencidas.
WITH m AS (
    SELECT workspace_id, LEAST(GREATEST(CASE WHEN jsonb_typeof(config->'rules'->'recovery_draft'->'max_attempts') = 'number'
                                             THEN (config->'rules'->'recovery_draft'->>'max_attempts')::numeric ELSE 2 END, 1), 5)::int AS max_attempts
      FROM tenant_configs WHERE active
), r AS (
    SELECT r.*, a.status AS action_status, a.executed_at, a.approved_by, a.error, row_number() OVER (PARTITION BY r.workspace_id ORDER BY r.id DESC) AS n
      FROM recovery_attempts r
      LEFT JOIN external_actions a ON a.workspace_id = r.workspace_id AND a.id = r.action_id
     WHERE r.purged_at IS NULL AND r.created_at > now() - interval '30 days' AND (NULLIF($1::text, '') IS NULL OR r.workspace_id = $1::text)
), q AS (
    SELECT r.workspace_id, jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'reason', r.reason, 'message', r.message, 'created_at', r.created_at, 'baseline_at', r.baseline_at,
               'score', o.score, 'stage', o.stage, 'max_attempts', m.max_attempts,
               'number', 1 + (SELECT count(*) FROM recovery_attempts b LEFT JOIN external_actions y ON y.workspace_id = b.workspace_id AND y.id = b.action_id
                               WHERE b.workspace_id = r.workspace_id AND b.opportunity_id = r.opportunity_id AND b.id < r.id
                                 AND (b.status IN ('manual', 'shadow') OR (b.status = 'proposed' AND y.status NOT IN ('cancelled', 'expired')))),
               'action', CASE WHEN r.action_id IS NOT NULL THEN jsonb_build_object('status', r.action_status, 'executed_at', r.executed_at, 'approved_by', r.approved_by, 'error', r.error) END,
               'contact', jsonb_build_object('name', c.name, 'tail', right(c.phone_e164, 4), 'channels', CASE WHEN h.chat_type IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(h.chat_type) END),
               'opt_out', x.info) ORDER BY r.id) AS attempts
      FROM r
      JOIN m ON m.workspace_id = r.workspace_id
      JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id
      JOIN chats h ON h.workspace_id = o.workspace_id AND h.chat_id = o.chat_id
      JOIN chat_people p ON p.workspace_id = h.workspace_id AND p.chat_id = h.chat_id
      LEFT JOIN contacts c ON c.workspace_id = h.workspace_id AND c.contact_id = h.contact_id
      LEFT JOIN LATERAL (SELECT jsonb_build_object('source', z.source, 'by', z.created_by, 'at', z.created_at, 'quote', z.evidence_quote) AS info
                           FROM contact_opt_outs z JOIN chat_people w ON w.workspace_id = z.workspace_id AND w.chat_id = z.chat_id
                          WHERE z.workspace_id = r.workspace_id AND z.revoked_at IS NULL AND w.person_key = p.person_key ORDER BY z.id DESC LIMIT 1) x ON true
     WHERE r.n <= 300
     GROUP BY r.workspace_id
)
SELECT t.workspace_id, COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet,
       COALESCE(q.attempts, '[]'::jsonb) AS attempts
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
