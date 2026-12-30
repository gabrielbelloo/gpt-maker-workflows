-- Escolhe as oportunidades paradas e pede o rascunho à IA (automação 2, D-075; Grill R4-Q2).
-- $1: só este workspace, ou vazio/NULL para todos os clientes ativos; $2: hora do dia (Brasil) a partir da qual o lote sai.
-- Lote diário que se recupera sozinho: roda várias vezes ao dia, mas cada cliente tem no máximo daily_limit retomadas novas por dia.
-- Só entra cliente com planilha (sem ela ninguém aprova) e com a tarefa recovery_draft configurada e ligada.
-- Regras em rules.recovery_draft; valor ausente ou fora da faixa usa o padrão ou o limite da tabela abaixo.
WITH cfg AS (
    SELECT t.workspace_id, CASE WHEN jsonb_typeof(c.config->'rules'->'recovery_draft') = 'object' THEN c.config->'rules'->'recovery_draft' ELSE '{}'::jsonb END AS r
      FROM tenants t
      JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
       AND extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo') >= $2::int
       AND COALESCE(c.config->'sheets'->>'spreadsheet_id', '') <> ''
       AND jsonb_typeof(c.config->'analysis'->'tasks'->'recovery_draft') = 'object'
       AND COALESCE(c.config->'analysis'->'tasks'->'recovery_draft'->>'enabled', 'true') <> 'false'
), lim AS (
    SELECT workspace_id, max(v) FILTER (WHERE k = 'min_score') AS min_score, max(v) FILTER (WHERE k = 'stall_days') AS stall_days, max(v) FILTER (WHERE k = 'max_days') AS max_days,
           max(v) FILTER (WHERE k = 'max_attempts') AS max_attempts, max(v) FILTER (WHERE k = 'interval_days') AS interval_days, max(v) FILTER (WHERE k = 'daily_limit') AS daily_limit
      FROM (SELECT cfg.workspace_id, d.k, LEAST(GREATEST(CASE WHEN jsonb_typeof(cfg.r->d.k) = 'number' THEN (cfg.r->>d.k)::numeric ELSE d.def END, d.lo), d.hi)::int AS v
              FROM cfg CROSS JOIN (VALUES ('min_score', 50, 0, 100), ('stall_days', 3, 1, 60), ('max_days', 30, 2, 365), ('max_attempts', 2, 1, 5),
                                          ('interval_days', 7, 1, 90), ('daily_limit', 10, 0, 100)) AS d(k, def, lo, hi)) z
     GROUP BY workspace_id
), people AS MATERIALIZED (
    SELECT q.workspace_id, q.chat_id, q.person_key FROM chat_people q JOIN lim ON lim.workspace_id = q.workspace_id
), last AS MATERIALIZED (
    SELECT m.workspace_id, m.chat_id, max(m.sent_at) FILTER (WHERE m.role = 'user') AS customer_at, max(m.sent_at) FILTER (WHERE m.role = 'assistant') AS company_at
      FROM lim l JOIN messages m ON m.workspace_id = l.workspace_id AND m.sent_at > now() - make_interval(days => l.max_days)
     GROUP BY m.workspace_id, m.chat_id
), hist AS MATERIALIZED (
    -- open: em andamento; counted: conta como tentativa e abre o intervalo; gap: só abre o intervalo (venceu sem decisão);
    -- later: não conta, a IA olha de novo depois de stall_days. Cancelada não pesa: o cliente voltou a falar.
    SELECT r.workspace_id, r.opportunity_id, p.person_key, GREATEST(r.created_at, a.executed_at) AS at,
           CASE WHEN r.status = 'drafting' OR a.status IN ('pending_approval', 'approved', 'executing', 'sending') THEN 'open'
                WHEN r.status IN ('manual', 'shadow', 'stopped') OR a.status IN ('executed', 'uncertain', 'failed', 'rejected') THEN 'counted'
                WHEN a.status = 'expired' THEN 'gap'
                WHEN r.status IN ('waiting', 'failed') THEN 'later' ELSE 'none' END AS effect
      FROM recovery_attempts r
      JOIN lim ON lim.workspace_id = r.workspace_id
      JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id
      JOIN people p ON p.workspace_id = o.workspace_id AND p.chat_id = o.chat_id
      LEFT JOIN external_actions a ON a.workspace_id = r.workspace_id AND a.id = r.action_id
), off AS MATERIALIZED (
    -- Pessoas fora desta rodada: pediram para não ser contatadas, estão falando em alguma conversa, ou têm retomada em andamento ou recente.
    SELECT p.workspace_id, p.person_key FROM contact_opt_outs x JOIN people p ON p.workspace_id = x.workspace_id AND p.chat_id = x.chat_id WHERE x.revoked_at IS NULL
    UNION
    SELECT p.workspace_id, p.person_key FROM last u JOIN lim l ON l.workspace_id = u.workspace_id JOIN people p ON p.workspace_id = u.workspace_id AND p.chat_id = u.chat_id
     WHERE u.customer_at > now() - make_interval(days => l.stall_days)
    UNION
    SELECT h.workspace_id, h.person_key FROM hist h JOIN lim l ON l.workspace_id = h.workspace_id
     WHERE h.effect = 'open' OR (h.effect IN ('counted', 'gap') AND h.at > now() - make_interval(days => l.interval_days))
), done AS MATERIALIZED (
    SELECT workspace_id, opportunity_id, count(*) FILTER (WHERE effect = 'counted') AS attempts, max(at) FILTER (WHERE effect = 'later') AS looked_at FROM hist GROUP BY workspace_id, opportunity_id
), cand AS (
    SELECT o.workspace_id, o.id, o.chat_id, o.score, p.person_key, u.customer_at AS last_customer, l.daily_limit
      FROM lim l
      JOIN opportunities o ON o.workspace_id = l.workspace_id AND o.status = 'open' AND o.stage IS NOT NULL AND o.score >= l.min_score
      JOIN chats h ON h.workspace_id = o.workspace_id AND h.chat_id = o.chat_id AND h.anonymized_at IS NULL AND NOT h.is_synthetic
      JOIN people p ON p.workspace_id = o.workspace_id AND p.chat_id = o.chat_id
      JOIN last u ON u.workspace_id = o.workspace_id AND u.chat_id = o.chat_id
      LEFT JOIN done d ON d.workspace_id = o.workspace_id AND d.opportunity_id = o.id
     WHERE u.customer_at <= now() - make_interval(days => l.stall_days)
       -- A empresa também não escreveu nesse tempo: evita duas retomadas seguidas quando alguém já falou com o cliente à mão.
       AND COALESCE(u.company_at, '-infinity') <= now() - make_interval(days => l.stall_days)
       -- A nota já considera a última mensagem do cliente.
       AND o.last_customer_message_at >= u.customer_at - interval '1 minute'
       AND COALESCE(d.attempts, 0) < l.max_attempts AND COALESCE(d.looked_at, '-infinity') <= now() - make_interval(days => l.stall_days)
       AND NOT EXISTS (SELECT 1 FROM off WHERE off.workspace_id = o.workspace_id AND off.person_key = p.person_key)
), person AS (
    -- Uma conversa por pessoa: a de maior nota.
    SELECT DISTINCT ON (workspace_id, person_key) * FROM cand ORDER BY workspace_id, person_key, score DESC, last_customer DESC, id
), pick AS (
    SELECT * FROM (SELECT person.*, row_number() OVER (PARTITION BY workspace_id ORDER BY score DESC, last_customer DESC, id) AS n FROM person) z
     WHERE z.n <= z.daily_limit - (SELECT count(*) FROM recovery_attempts r WHERE r.workspace_id = z.workspace_id
                                     AND r.created_at >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
), j AS (
    INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
    SELECT workspace_id, 'recovery_draft', 'chat', chat_id, last_customer, now() FROM pick
    ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO NOTHING
    RETURNING id, workspace_id, subject_id
), r AS (
    INSERT INTO recovery_attempts (workspace_id, opportunity_id, job_id, baseline_at)
    SELECT pick.workspace_id, pick.id, j.id, pick.last_customer FROM pick JOIN j ON j.workspace_id = pick.workspace_id AND j.subject_id = pick.chat_id
    RETURNING 1
)
SELECT (SELECT count(*) FROM person) AS stalled, (SELECT count(*) FROM r) AS selected;
