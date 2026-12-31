-- O que os clientes disseram nos últimos 28 dias, por cliente ativo com planilha, para a aba "Falas de clientes" (automação 7, D-079).
-- $1: só este workspace, ou vazio/NULL para todos. Até 500 por cliente, as mais recentes. Do telefone, só o final.
WITH m AS (
    SELECT m.*, row_number() OVER (PARTITION BY m.workspace_id ORDER BY m.said_at DESC, m.id DESC) AS n
      FROM voc_mentions m
     WHERE m.purged_at IS NULL AND m.said_at > now() - interval '28 days' AND (NULLIF($1::text, '') IS NULL OR m.workspace_id = $1::text)
), q AS (
    SELECT m.workspace_id, jsonb_agg(jsonb_build_object('id', m.id, 'said_at', m.said_at, 'kind', m.kind, 'category', m.category_name, 'status', m.category_status, 'summary', m.summary,
               'quote', m.evidence_quote, 'agent_name', a.name, 'contact', jsonb_build_object('name', o.name, 'tail', right(o.phone_e164, 4),
               'channels', CASE WHEN h.chat_type IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(h.chat_type) END)) ORDER BY m.said_at, m.id) AS items
      FROM m
      JOIN chats h ON h.workspace_id = m.workspace_id AND h.chat_id = m.chat_id
      LEFT JOIN contacts o ON o.workspace_id = h.workspace_id AND o.contact_id = h.contact_id
      LEFT JOIN agents a ON a.workspace_id = h.workspace_id AND a.agent_id = h.agent_id
     WHERE m.n <= 500
     GROUP BY m.workspace_id
)
SELECT t.workspace_id, COALESCE(q.items, '[]'::jsonb) AS items
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active AND COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> ''
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
