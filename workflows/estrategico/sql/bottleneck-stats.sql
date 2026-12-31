-- Indicadores de atendimento por dia e o limite do normal de cada um (automação 18, D-078). Uma linha por cliente ativo.
-- $1: só este workspace, ou vazio/NULL para todos. Dias de Brasília: os 7 últimos fechados que a sincronização já cobriu.
--
-- first_reply: 1ª mensagem do cliente → 1ª resposta (agente ou pessoa); não conta quando a empresa escreveu primeiro.
-- human_wait: cada pedido de pessoa (fila) → uma pessoa assume ou responde, ou a conversa volta ao agente. Dia e hora do pedido.
-- duration: início → fim do atendimento encerrado, no dia do fim. transfers: pedidos de pessoa por atendimento, no dia do início.
-- Sem resposta até agora vale infinito: o pior caso não some da mediana nem do percentil.
-- value: mediana do dia; p90: percentil 90 dos valores dos 28 dias anteriores. Em transfers, value é a média do dia e p90 é o das
-- médias diárias (dias com 5 atendimentos ou mais). covered: já havia dado 28 dias antes. Os números vão como texto por causa do infinito.
WITH w AS MATERIALIZED (
    SELECT t.workspace_id, t.name, c.config->'rules'->'bottlenecks' AS rules, COALESCE(c.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet,
           (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today, (SELECT max(a.synced_at) FROM agents a WHERE a.workspace_id = t.workspace_id) AS synced_at
      FROM tenants t
      JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
), d AS MATERIALIZED (
    SELECT w.workspace_id, w.today - g AS day FROM w, generate_series(1, 7) g
     WHERE w.synced_at >= (w.today - g + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'
), s AS MATERIALIZED ( -- cada atendimento vai até o próximo da mesma conversa; a notificação de início chega 1 s antes de start_at (teste)
    SELECT i.workspace_id, i.interaction_id, i.chat_id, i.agent_id, i.start_at, i.ended_at, i.until_at
      FROM (SELECT x.workspace_id, x.interaction_id, x.chat_id, x.agent_id, x.start_at, CASE WHEN x.status = 'RESOLVED' THEN x.resolved_at END AS ended_at,
                   COALESCE(lead(x.start_at) OVER (PARTITION BY x.workspace_id, x.chat_id ORDER BY x.start_at, x.interaction_id) - interval '2 seconds', 'infinity') AS until_at
              FROM interactions x JOIN w ON w.workspace_id = x.workspace_id
             WHERE x.start_at IS NOT NULL AND (x.resolved_at IS NULL OR x.resolved_at > now() - interval '45 days')) i
      JOIN chats h ON h.workspace_id = i.workspace_id AND h.chat_id = i.chat_id AND NOT h.is_synthetic
      JOIN agents a ON a.workspace_id = i.workspace_id AND a.agent_id = i.agent_id AND a.role = 'analyzed'
), e AS MATERIALIZED (
    SELECT s.workspace_id, s.interaction_id, s.agent_id, m.sent_at, m.sequence, m.human_user_id,
           CASE WHEN m.role = 'user' THEN 'customer'
                WHEN m.role = 'assistant' THEN CASE WHEN m.has_error IS TRUE THEN NULL WHEN m.human_user_id IS NULL THEN 'agent' ELSE 'person' END
                WHEN m.notification_type = 'START_INTERACTION_HUMAN' THEN 'takeover'
                WHEN m.notification_type = 'TRANSFER_AGENT' THEN 'back'
                WHEN m.notification_type LIKE 'TRANSFER\_%' THEN 'request' END AS kind
      FROM s
      JOIN messages m ON m.workspace_id = s.workspace_id AND m.chat_id = s.chat_id AND m.sent_at >= s.start_at - interval '2 seconds' AND m.sent_at < s.until_at
), r AS (
    SELECT z.workspace_id, z.agent_id, z.asked_at, min(z.sent_at) FILTER (WHERE z.kind <> 'customer') AS replied_at
      FROM (SELECT e.*, min(e.sent_at) FILTER (WHERE e.kind = 'customer') OVER (PARTITION BY e.workspace_id, e.interaction_id) AS asked_at
              FROM e WHERE e.kind IN ('customer', 'agent', 'person')) z
     WHERE z.asked_at IS NOT NULL
     GROUP BY z.workspace_id, z.interaction_id, z.agent_id, z.asked_at
    HAVING COALESCE(min(z.sent_at) FILTER (WHERE z.kind <> 'customer') >= z.asked_at, true)
), f AS (
    SELECT z.*, lag(z.kind) OVER (PARTITION BY z.workspace_id, z.interaction_id ORDER BY z.sent_at, z.sequence) AS before
      FROM (SELECT e.workspace_id, e.interaction_id, e.agent_id, e.sent_at, e.sequence, e.human_user_id, CASE WHEN e.kind IN ('person', 'takeover') THEN 'human' ELSE e.kind END AS kind
              FROM e WHERE e.kind IN ('person', 'takeover', 'back', 'request')) z
), q AS MATERIALIZED ( -- pedido repetido antes de alguém assumir é o mesmo pedido; o que vem depois dele é a resposta
    SELECT f.*, lead(f.sent_at) OVER o AS answered_at, lead(f.kind) OVER o AS answer, lead(f.human_user_id) OVER o AS person
      FROM f WHERE f.kind <> 'request' OR f.before IS DISTINCT FROM 'request'
    WINDOW o AS (PARTITION BY f.workspace_id, f.interaction_id ORDER BY f.sent_at, f.sequence)
), x AS (
    SELECT r.workspace_id, 'first_reply' AS metric, r.asked_at AS at, r.agent_id, NULL::text AS person, COALESCE(extract(epoch FROM r.replied_at - r.asked_at), 'Infinity')::float8 AS v FROM r
    UNION ALL
    SELECT q.workspace_id, 'human_wait', q.sent_at, q.agent_id, CASE WHEN q.answer = 'human' THEN q.person END, COALESCE(extract(epoch FROM q.answered_at - q.sent_at), 'Infinity')::float8 FROM q WHERE q.kind = 'request'
    UNION ALL
    SELECT s.workspace_id, 'duration', s.ended_at, s.agent_id, NULL, extract(epoch FROM s.ended_at - s.start_at)::float8 FROM s WHERE s.ended_at >= s.start_at
    UNION ALL
    SELECT s.workspace_id, 'transfers', s.start_at, s.agent_id, NULL, count(q.kind)::float8
      FROM s LEFT JOIN q ON q.workspace_id = s.workspace_id AND q.interaction_id = s.interaction_id AND q.kind = 'request'
     GROUP BY s.workspace_id, s.interaction_id, s.start_at, s.agent_id
), k AS MATERIALIZED (
    SELECT x.workspace_id, x.metric, z.scope, z.id, (x.at AT TIME ZONE 'America/Sao_Paulo')::date AS day, x.v
      FROM x, LATERAL (VALUES ('total', ''), ('agent', x.agent_id), ('person', x.person),
                              ('hour', CASE WHEN x.metric IN ('first_reply', 'human_wait') THEN to_char(x.at AT TIME ZONE 'America/Sao_Paulo', 'HH24') END)) z(scope, id)
     WHERE z.id IS NOT NULL
), times AS (
    SELECT d.workspace_id, d.day, k.metric, k.scope, k.id, count(*) FILTER (WHERE k.day = d.day) AS n,
           percentile_disc(0.5) WITHIN GROUP (ORDER BY k.v) FILTER (WHERE k.day = d.day) AS value,
           count(*) FILTER (WHERE k.day = d.day AND k.v = 'Infinity') AS unanswered,
           count(*) FILTER (WHERE k.day BETWEEN d.day - 28 AND d.day - 1) AS base_n,
           percentile_disc(0.9) WITHIN GROUP (ORDER BY k.v) FILTER (WHERE k.day BETWEEN d.day - 28 AND d.day - 1) AS p90,
           min(k.day) <= d.day - 28 AS covered
      FROM d JOIN k ON k.workspace_id = d.workspace_id AND k.metric <> 'transfers' AND k.day BETWEEN d.day - 35 AND d.day
     GROUP BY d.workspace_id, d.day, k.metric, k.scope, k.id
    HAVING count(*) FILTER (WHERE k.day = d.day) > 0
), daily AS MATERIALIZED (
    SELECT k.workspace_id, k.scope, k.id, k.day, count(*) AS n, avg(k.v) AS v FROM k WHERE k.metric = 'transfers' GROUP BY k.workspace_id, k.scope, k.id, k.day
), stats AS (
    SELECT * FROM times
    UNION ALL
    SELECT d.workspace_id, d.day, 'transfers', b.scope, b.id, max(b.n) FILTER (WHERE b.day = d.day), max(b.v) FILTER (WHERE b.day = d.day), 0,
           count(*) FILTER (WHERE b.day BETWEEN d.day - 28 AND d.day - 1 AND b.n >= 5),
           percentile_disc(0.9) WITHIN GROUP (ORDER BY b.v) FILTER (WHERE b.day BETWEEN d.day - 28 AND d.day - 1 AND b.n >= 5), min(b.day) <= d.day - 28
      FROM d JOIN daily b ON b.workspace_id = d.workspace_id AND b.day BETWEEN d.day - 35 AND d.day
     GROUP BY d.workspace_id, d.day, b.scope, b.id
    HAVING count(*) FILTER (WHERE b.day = d.day) > 0
)
SELECT w.workspace_id, w.name, w.rules, w.has_sheet, to_char(w.today, 'YYYY-MM-DD') AS today,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('day', to_char(t.day, 'YYYY-MM-DD'), 'metric', t.metric, 'scope', t.scope, 'id', t.id, 'name', COALESCE(a.name, p.name),
                                  'n', t.n, 'value', t.value::text, 'unanswered', t.unanswered, 'base_n', t.base_n, 'p90', t.p90::text, 'covered', t.covered) ORDER BY t.day, t.metric, t.scope, t.id)
                   FROM stats t
                   LEFT JOIN agents a ON t.scope = 'agent' AND a.workspace_id = t.workspace_id AND a.agent_id = t.id
                   LEFT JOIN attendants p ON t.scope = 'person' AND p.workspace_id = t.workspace_id AND p.human_user_id = t.id
                  WHERE t.workspace_id = w.workspace_id), '[]'::jsonb) AS stats
  FROM w ORDER BY w.workspace_id;
