-- Extrações comerciais prontas e ainda não aproveitadas (automação 16, D-074): só a mais nova de cada conversa.
-- $1: só este workspace, ou vazio/NULL para todos os clientes ativos; $2: máximo de conversas por rodada.
-- opportunity_id nulo: conversa sem oportunidade aberta, ou análise que só cobre mensagens de antes do último fechamento.
WITH j AS (
    SELECT DISTINCT ON (a.workspace_id, a.subject_id) a.id, a.workspace_id, a.subject_id AS chat_id, a.covered_until, a.result_run_id, a.finished_at
      FROM analysis_jobs a
     WHERE a.job_type = 'crm_extract' AND a.subject_type = 'chat' AND a.status = 'done' AND a.consumed_at IS NULL
       AND (NULLIF($1::text, '') IS NULL OR a.workspace_id = $1::text)
     ORDER BY a.workspace_id, a.subject_id, a.covered_until DESC, a.id DESC
)
SELECT j.id AS job_id, j.workspace_id, r.output, c.config->'rules' AS rules, o.id AS opportunity_id,
       (SELECT jsonb_object_agg(f.field, jsonb_build_object('value', f.value, 'source', f.source, 'said_at', f.said_at, 'updated_at', f.updated_at, 'purged', f.purged_at IS NOT NULL))
          FROM commercial_fields f WHERE f.workspace_id = j.workspace_id AND f.opportunity_id = o.id) AS fields,
       (SELECT jsonb_agg(jsonb_build_object('field', s.field, 'value', s.value, 'status', s.status))
          FROM commercial_suggestions s WHERE s.workspace_id = j.workspace_id AND s.opportunity_id = o.id AND s.status IN ('pending', 'rejected') AND s.value IS NOT NULL) AS suggestions,
       (SELECT jsonb_object_agg(m.message_id, jsonb_build_object('role', m.role, 'sent_at', m.sent_at))
          FROM messages m WHERE m.workspace_id = j.workspace_id AND m.chat_id = j.chat_id
           AND m.message_id IN (SELECT e #>> '{}' FROM jsonb_path_query(r.output, '$.fields[*].evidence[*].message_id') AS e)) AS messages
  FROM j
  JOIN tenants t ON t.workspace_id = j.workspace_id AND t.status = 'active'
  JOIN tenant_configs c ON c.workspace_id = j.workspace_id AND c.active
  LEFT JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
  LEFT JOIN opportunities o ON o.workspace_id = j.workspace_id AND o.chat_id = j.chat_id AND o.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM opportunities p WHERE p.workspace_id = j.workspace_id AND p.chat_id = j.chat_id AND p.closed_at >= j.covered_until)
 ORDER BY j.finished_at, j.id
 LIMIT $2::int;
