-- Voz do cliente por semana (segunda a domingo, horário de Brasília) e por cliente ativo com planilha, para o relatório (automação 7, D-079).
-- $1: só este workspace, ou vazio/NULL para todos. As 8 últimas semanas completas: 4 no relatório e 4 antes delas, para comparar.
-- people: clientes diferentes que escreveram na semana e cuja conversa foi analisada até aquela mensagem.
-- counts: clientes diferentes por semana e categoria (category_id nulo: qualquer assunto). all_ids: para tirar da planilha o que mudou de lugar.
WITH w AS (
    SELECT g AS n, e.ends - (g + 1) * interval '7 days' AS starts, (e.ends - (g + 1) * interval '7 days') AT TIME ZONE 'America/Sao_Paulo' AS from_at, (e.ends - g * interval '7 days') AT TIME ZONE 'America/Sao_Paulo' AS to_at
      FROM (SELECT date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AS ends) e, generate_series(0, 7) g
), t AS (
    SELECT t.workspace_id FROM tenants t
      JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active AND COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> ''
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
), done AS MATERIALIZED (
    SELECT j.workspace_id, j.subject_id AS chat_id, max(j.covered_until) AS covered_until, p.person_key
      FROM analysis_jobs j JOIN t ON t.workspace_id = j.workspace_id
      JOIN chat_people p ON p.workspace_id = j.workspace_id AND p.chat_id = j.subject_id
     WHERE j.job_type = 'voc' AND j.subject_type = 'chat' AND j.status = 'done'
     GROUP BY j.workspace_id, j.subject_id, p.person_key
), wrote AS (
    SELECT d.workspace_id, w.n, count(DISTINCT d.person_key) AS people
      FROM done d CROSS JOIN w
     WHERE EXISTS (SELECT 1 FROM messages m WHERE m.workspace_id = d.workspace_id AND m.chat_id = d.chat_id AND m.role = 'user'
                      AND m.sent_at >= w.from_at AND m.sent_at < w.to_at AND m.sent_at <= d.covered_until)
     GROUP BY d.workspace_id, w.n
), k AS (
    SELECT m.workspace_id, w.n, m.category_id, min(m.category_name) AS name, min(m.category_status) AS status, count(*) AS mentions, count(DISTINCT m.person_key) AS people,
           count(DISTINCT m.person_key) FILTER (WHERE m.kind = 'complaint') AS complaint, count(DISTINCT m.person_key) FILTER (WHERE m.kind = 'difficulty') AS difficulty,
           count(DISTINCT m.person_key) FILTER (WHERE m.kind = 'need') AS need, count(DISTINCT m.person_key) FILTER (WHERE m.kind = 'praise') AS praise,
           count(DISTINCT m.person_key) FILTER (WHERE m.kind IN ('complaint', 'difficulty')) AS problem
      FROM voc_mentions m JOIN t ON t.workspace_id = m.workspace_id JOIN w ON m.said_at >= w.from_at AND m.said_at < w.to_at
     GROUP BY GROUPING SETS ((m.workspace_id, w.n), (m.workspace_id, w.n, m.category_id))
)
SELECT t.workspace_id,
       (SELECT jsonb_agg(jsonb_build_object('n', w.n, 'start', to_char(w.starts, 'YYYY-MM-DD'), 'end', to_char(w.starts + interval '6 days', 'YYYY-MM-DD'), 'people', COALESCE(o.people, 0)) ORDER BY w.n)
          FROM w LEFT JOIN wrote o ON o.workspace_id = t.workspace_id AND o.n = w.n) AS weeks,
       COALESCE((SELECT jsonb_agg(to_jsonb(k) - 'workspace_id' ORDER BY k.n, k.people DESC, k.category_id) FROM k WHERE k.workspace_id = t.workspace_id), '[]'::jsonb) AS counts,
       COALESCE((SELECT jsonb_agg(c.category_id ORDER BY c.category_id) FROM voc_categories c WHERE c.workspace_id = t.workspace_id), '[]'::jsonb) AS all_ids
  FROM t
 ORDER BY t.workspace_id;
