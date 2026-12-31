-- Fatos de risco de churn por pessoa, uma linha por cliente ativo com a tarefa churn ligada (automação 21, D-080).
-- $1: só este workspace, ou vazio/NULL para todos. Só entra quem tem algum sinal nos últimos 30 dias.
-- Os sinais anteriores à última decisão sobre a pessoa (mantido, perdido, falso positivo, vencido) não contam de novo.
-- contact: dias com mensagem do cliente nos últimos 14 dias contra os 56 anteriores, só para quem tinha rotina: 8 dias em 3 das 4
-- quinzenas. Se o movimento de todos caiu pela metade (feriado, sincronização parada), a queda não é de um cliente e não conta.
WITH t AS MATERIALIZED (
    SELECT t.workspace_id, c.config->'rules'->'churn' AS rules, (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today,
           ARRAY(SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_chat_types', '[]'))) AS excluded_types,
           ARRAY(SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_context_prefixes', '[]'))) AS excluded_prefixes
      FROM tenants t
      JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
       AND jsonb_typeof(c.config->'analysis'->'tasks'->'churn') = 'object' AND COALESCE(c.config->'analysis'->'tasks'->'churn'->>'enabled', 'true') <> 'false'
), who AS MATERIALIZED (
    SELECT h.workspace_id, h.chat_id, p.person_key
      FROM t
      JOIN chats h ON h.workspace_id = t.workspace_id AND NOT h.is_synthetic AND (h.chat_type IS NULL OR NOT (h.chat_type = ANY (t.excluded_types)))
       AND NOT EXISTS (SELECT 1 FROM unnest(t.excluded_prefixes) AS e(x) WHERE starts_with(h.context_id, e.x))
      JOIN agents a ON a.workspace_id = h.workspace_id AND a.agent_id = h.agent_id AND a.role = 'analyzed'
      JOIN chat_people p ON p.workspace_id = h.workspace_id AND p.chat_id = h.chat_id
), closed AS (
    SELECT c.workspace_id, p.person_key, max(c.decided_at) AS at
      FROM t JOIN cases c ON c.workspace_id = t.workspace_id AND c.case_type = 'churn' AND c.status NOT IN ('open', 'in_progress')
      JOIN chat_people p ON p.workspace_id = c.workspace_id AND p.chat_id = c.chat_id
     GROUP BY c.workspace_id, p.person_key
), last_run AS ( -- a análise mais nova de cada conversa já leu os 30 dias: vale no lugar das anteriores
    SELECT DISTINCT ON (j.workspace_id, j.subject_id) j.workspace_id, w.person_key, j.subject_id AS chat_id, j.covered_until, r.id AS run_id, r.output
      FROM analysis_jobs j
      JOIN who w ON w.workspace_id = j.workspace_id AND w.chat_id = j.subject_id
      JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
     WHERE j.job_type = 'churn' AND j.subject_type = 'chat' AND j.status = 'done' AND j.covered_until > now() - interval '30 days'
     ORDER BY j.workspace_id, j.subject_id, j.covered_until DESC, j.id DESC
), said AS (
    SELECT m.workspace_id, m.person_key, count(DISTINCT (m.said_at AT TIME ZONE 'America/Sao_Paulo')::date) AS days, max(m.said_at) AS last_at,
           jsonb_agg(jsonb_build_object('chat_id', m.chat_id, 'message_id', m.message_id, 'quote', m.evidence_quote) ORDER BY m.said_at DESC, m.id DESC) AS items
      FROM voc_mentions m
      JOIN who w ON w.workspace_id = m.workspace_id AND w.chat_id = m.chat_id
      LEFT JOIN closed c ON c.workspace_id = m.workspace_id AND c.person_key = m.person_key
     WHERE m.kind = 'complaint' AND m.category_status <> 'rejected' AND m.purged_at IS NULL
       AND m.said_at > GREATEST(now() - interval '30 days', COALESCE(c.at, '-infinity'))
     GROUP BY m.workspace_id, m.person_key
    HAVING count(DISTINCT (m.said_at AT TIME ZONE 'America/Sao_Paulo')::date) >= 2
), unsolved AS (
    SELECT u.workspace_id, w.person_key, count(*) AS total, max(COALESCE(i.resolved_at, u.created_at)) AS last_at,
           (array_agg(u.chat_id ORDER BY COALESCE(i.resolved_at, u.created_at) DESC, u.id DESC))[1] AS chat_id
      FROM cases u
      JOIN who w ON w.workspace_id = u.workspace_id AND w.chat_id = u.chat_id
      LEFT JOIN interactions i ON i.workspace_id = u.workspace_id AND i.interaction_id = u.subject_id
      LEFT JOIN closed c ON c.workspace_id = u.workspace_id AND c.person_key = w.person_key
     WHERE u.case_type = 'unresolved' AND u.status IN ('open', 'in_progress')
       AND COALESCE(i.resolved_at, u.created_at) > GREATEST(now() - interval '30 days', COALESCE(c.at, '-infinity'))
     GROUP BY u.workspace_id, w.person_key
), habit AS MATERIALIZED (
    SELECT w.workspace_id, w.person_key, max(m.sent_at) AS last_at, (array_agg(w.chat_id ORDER BY m.sent_at DESC))[1] AS chat_id,
           count(DISTINCT d.day) FILTER (WHERE d.day > t.today - 14) AS recent, count(DISTINCT d.day) FILTER (WHERE d.day <= t.today - 14) AS before,
           count(DISTINCT (t.today - 14 - d.day) / 14) FILTER (WHERE d.day <= t.today - 14) AS fortnights
      FROM t
      JOIN who w ON w.workspace_id = t.workspace_id
      JOIN messages m ON m.workspace_id = w.workspace_id AND m.chat_id = w.chat_id AND m.role = 'user' AND m.sent_at > now() - interval '71 days'
     CROSS JOIN LATERAL (SELECT (m.sent_at AT TIME ZONE 'America/Sao_Paulo')::date AS day) d
     WHERE d.day > t.today - 70
     GROUP BY w.workspace_id, w.person_key
), quiet AS (
    SELECT h.workspace_id, h.person_key, h.last_at, h.chat_id, h.recent, h.before
      FROM habit h
      JOIN (SELECT workspace_id, sum(recent) AS recent, sum(before) AS before FROM habit GROUP BY workspace_id) g ON g.workspace_id = h.workspace_id
      LEFT JOIN closed c ON c.workspace_id = h.workspace_id AND c.person_key = h.person_key
     WHERE h.before >= 8 AND h.fortnights >= 3 AND h.recent * 16 <= h.before AND g.recent * 8 >= g.before -- até 1/4 da quinzena típica; todos, pelo menos metade
       AND h.last_at > GREATEST(now() - interval '30 days', COALESCE(c.at, '-infinity'))
), k AS (
    SELECT workspace_id, person_key FROM last_run WHERE jsonb_path_exists(output, '$.signals[*]')
    UNION SELECT workspace_id, person_key FROM said
    UNION SELECT workspace_id, person_key FROM unsolved
    UNION SELECT workspace_id, person_key FROM quiet
), runs AS (
    SELECT l.workspace_id, l.person_key, jsonb_agg(jsonb_build_object('chat_id', l.chat_id, 'run_id', l.run_id, 'covered_until', l.covered_until, 'output', l.output,
               'messages', COALESCE((SELECT jsonb_object_agg(m.message_id, m.sent_at) FROM messages m
                                      WHERE m.workspace_id = l.workspace_id AND m.chat_id = l.chat_id AND m.role = 'user'
                                        AND m.message_id IN (SELECT e #>> '{}' FROM jsonb_path_query(l.output, '$.signals[*].evidence[*].message_id') AS e)), '{}'::jsonb),
               'earlier_day', EXISTS (SELECT 1 FROM messages m WHERE m.workspace_id = l.workspace_id AND m.chat_id = l.chat_id AND m.role = 'user' AND m.sent_at > l.covered_until - interval '30 days'
                                         AND m.sent_at < date_trunc('day', l.covered_until AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')) ORDER BY l.covered_until DESC, l.chat_id) AS runs
      FROM last_run l JOIN k ON k.workspace_id = l.workspace_id AND k.person_key = l.person_key
     GROUP BY l.workspace_id, l.person_key
), facts AS (
    SELECT k.workspace_id, jsonb_agg(jsonb_build_object('decided_at', c.at, 'runs', COALESCE(r.runs, '[]'::jsonb),
               'complaints', CASE WHEN s.days IS NULL THEN NULL ELSE jsonb_build_object('days', s.days, 'last_at', s.last_at, 'items', jsonb_path_query_array(s.items, '$[0 to 1]')) END,
               'cases', CASE WHEN u.total IS NULL THEN NULL ELSE jsonb_build_object('total', u.total, 'last_at', u.last_at, 'chat_id', u.chat_id) END,
               'contact', CASE WHEN q.before IS NULL THEN NULL ELSE jsonb_build_object('recent', q.recent, 'before', q.before, 'last_at', q.last_at, 'chat_id', q.chat_id) END) ORDER BY k.person_key) AS people
      FROM k
      LEFT JOIN closed c ON c.workspace_id = k.workspace_id AND c.person_key = k.person_key
      LEFT JOIN said s ON s.workspace_id = k.workspace_id AND s.person_key = k.person_key
      LEFT JOIN unsolved u ON u.workspace_id = k.workspace_id AND u.person_key = k.person_key
      LEFT JOIN quiet q ON q.workspace_id = k.workspace_id AND q.person_key = k.person_key
      LEFT JOIN runs r ON r.workspace_id = k.workspace_id AND r.person_key = k.person_key
     GROUP BY k.workspace_id
)
SELECT t.workspace_id, t.rules, COALESCE(f.people, '[]'::jsonb) AS people
  FROM t LEFT JOIN facts f ON f.workspace_id = t.workspace_id
 ORDER BY t.workspace_id;
