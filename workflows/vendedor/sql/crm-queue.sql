-- Registro comercial por cliente ativo, para a aba "CRM" (automação 16, D-074). $1: só este workspace, ou vazio/NULL para todos.
-- Entram as oportunidades abertas que já chegaram à nota de corte, com mensagem nos últimos 90 dias (como na aba
-- "Oportunidades"), até 80 por cliente (6 campos cada, limite de 500 linhas da aba). Do telefone, só o final.
WITH o AS (
    SELECT p.*, row_number() OVER (PARTITION BY p.workspace_id ORDER BY p.last_customer_message_at DESC, p.id DESC) AS n
      FROM opportunities p
     WHERE p.hot_at IS NOT NULL AND p.status = 'open' AND p.last_customer_message_at > now() - interval '90 days'
       AND (NULLIF($1::text, '') IS NULL OR p.workspace_id = $1::text)
), q AS (
    SELECT o.workspace_id, jsonb_agg(jsonb_build_object('id', o.id || ':' || k.field, 'opportunity_id', o.id, 'field', k.field, 'opened_at', o.opened_at,
               'contact', jsonb_build_object('name', c.name, 'tail', right(c.phone_e164, 4), 'channels', CASE WHEN h.chat_type IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(h.chat_type) END),
               'value', f.value, 'source', f.source, 'confidence', f.confidence, 'evidence_quote', f.evidence_quote, 'said_at', f.said_at, 'updated_by', f.updated_by, 'updated_at', f.updated_at,
               'suggestion', CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('id', s.id, 'value', s.value, 'confidence', s.confidence, 'evidence_quote', s.evidence_quote) END)
               ORDER BY o.id, k.n) AS fields
      FROM o
      JOIN chats h ON h.workspace_id = o.workspace_id AND h.chat_id = o.chat_id
      LEFT JOIN contacts c ON c.workspace_id = h.workspace_id AND c.contact_id = h.contact_id
     CROSS JOIN unnest(ARRAY['product', 'need', 'budget', 'deadline', 'objections', 'commitments']) WITH ORDINALITY AS k(field, n)
      LEFT JOIN commercial_fields f ON f.workspace_id = o.workspace_id AND f.opportunity_id = o.id AND f.field = k.field AND f.purged_at IS NULL
      LEFT JOIN commercial_suggestions s ON s.workspace_id = o.workspace_id AND s.opportunity_id = o.id AND s.field = k.field AND s.status = 'pending'
     WHERE o.n <= 80 AND (f.field IS NOT NULL OR s.id IS NOT NULL)
     GROUP BY o.workspace_id
)
SELECT t.workspace_id, COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet, COALESCE(q.fields, '[]'::jsonb) AS fields
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
