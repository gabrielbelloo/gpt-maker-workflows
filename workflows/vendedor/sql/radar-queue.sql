-- Oportunidades que já chegaram à nota de corte, por cliente ativo (automação 1, D-073): aba "Oportunidades" e alertas.
-- $1: só este workspace, ou vazio/NULL para todos. Entram as abertas com mensagem do cliente nos últimos 90 dias e as
-- fechadas nos últimos 30, até 500 por cliente (abertas e recentes primeiro). Do telefone, só o final.
WITH o AS (
    SELECT p.*, row_number() OVER (PARTITION BY p.workspace_id ORDER BY p.status = 'open' DESC, p.last_customer_message_at DESC, p.id DESC) AS n
      FROM opportunities p
     WHERE p.hot_at IS NOT NULL AND (NULLIF($1::text, '') IS NULL OR p.workspace_id = $1::text)
       AND ((p.status = 'open' AND p.last_customer_message_at > now() - interval '90 days') OR p.closed_at > now() - interval '30 days')
), q AS (
    SELECT o.workspace_id, jsonb_agg(jsonb_build_object('opportunity_id', o.id, 'status', o.status, 'score', o.score, 'stage', o.stage, 'opened_at', o.opened_at,
               'analyzed_at', o.analyzed_at, 'last_customer_message_at', o.last_customer_message_at, 'alerted_stages', to_jsonb(o.alerted_stages), 'closed_by', o.closed_by,
               'contact', jsonb_build_object('name', k.name, 'tail', right(k.phone_e164, 4), 'channels', CASE WHEN h.chat_type IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(h.chat_type) END),
               'signals', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', s.kind, 'value', s.value, 'in_catalog', s.in_catalog, 'evidence_quote', s.evidence_quote) ORDER BY s.id), '[]'::jsonb)
                             FROM opportunity_signals s WHERE s.workspace_id = o.workspace_id AND s.opportunity_id = o.id AND s.analyst_run_id = o.analyst_run_id)) ORDER BY o.id) AS opportunities
      FROM o
      JOIN chats h ON h.workspace_id = o.workspace_id AND h.chat_id = o.chat_id
      LEFT JOIN contacts k ON k.workspace_id = h.workspace_id AND k.contact_id = h.contact_id
     WHERE o.n <= 500
     GROUP BY o.workspace_id
)
SELECT t.workspace_id, COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet, g.config->'rules'->'intent' AS rules,
       COALESCE(q.opportunities, '[]'::jsonb) AS opportunities
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
