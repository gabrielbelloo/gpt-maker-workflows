-- Fila de aprovação por cliente, para a aba "Aprovações" (D-070). $1: só este workspace, ou vazio/NULL para todos.
-- Uma linha por cliente ativo com planilha configurada ou com pedido em aberto (sem planilha, o pedido vira falha
-- registrada em vez de esquecido). actions: pedidos que exigem aprovação, em aberto ou encerrados há até 30 dias;
-- depois disso a linha sai da planilha (LGPD, D-060). Até 500 por cliente, os em aberto primeiro.
WITH a AS (
    SELECT x.*, row_number() OVER (PARTITION BY x.workspace_id
                                   ORDER BY x.status IN ('pending_approval', 'approved', 'executing', 'sending') DESC, x.id DESC) AS n
      FROM external_actions x
     WHERE x.requires_approval AND x.purged_at IS NULL AND (NULLIF($1::text, '') IS NULL OR x.workspace_id = $1::text)
       AND (x.status IN ('pending_approval', 'approved', 'executing', 'sending') OR x.updated_at > now() - interval '30 days')
), q AS (
    SELECT a.workspace_id,
           jsonb_agg(jsonb_build_object(
               'action_id', a.id, 'check', left(a.payload_hash, 8), 'action_type', a.action_type, 'status', a.status,
               'overdue', a.status = 'pending_approval' AND a.expires_at <= now(), 'created_at', a.created_at, 'expires_at', a.expires_at,
               'executed_at', a.executed_at, 'approved_by', a.approved_by, 'error', a.error, 'body', a.payload->'body',
               'contact_name', c.name, 'chat_tail', right(c.phone_e164, 4), 'agent_name', w.name) ORDER BY a.id) AS actions
      FROM a
      LEFT JOIN chats h ON a.action_type = 'send_message' AND h.workspace_id = a.workspace_id
                       AND h.chat_id = substring(a.payload->>'path' FROM '^/v2/chat/([^/]+)/send-message$')
      LEFT JOIN contacts c ON c.workspace_id = h.workspace_id AND c.contact_id = h.contact_id
      LEFT JOIN agents w ON a.action_type = 'create_training' AND w.workspace_id = a.workspace_id
                        AND w.agent_id = substring(a.payload->>'path' FROM '^/v2/agent/([^/]+)/trainings$')
     WHERE a.n <= 500
     GROUP BY a.workspace_id
)
SELECT t.workspace_id, COALESCE(q.actions, '[]'::jsonb) AS actions
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
   AND (COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' OR jsonb_path_exists(COALESCE(q.actions, '[]'::jsonb), '$[*] ? (@.status == "pending_approval")'))
 ORDER BY t.workspace_id;
