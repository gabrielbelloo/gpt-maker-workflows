-- Grava o resultado de uma análise de intenção e marca o job como aproveitado, na mesma transação (automação 1, D-073).
-- $1: workspace; $2: job; $3: JSON de radarResult ({score, stage, confidence, hot, signals}), ou vazio (resposta expurgada).
-- Uma oportunidade aberta por chat. Sem interesse (stage nulo), só atualiza a que já existe. Repetir não muda nada.
-- Não vale análise mais velha que a gravada, nem a que só cobre mensagens de antes do último fechamento.
WITH j AS (
    UPDATE analysis_jobs SET consumed_at = now(), updated_at = now()
     WHERE workspace_id = $1::text AND id = $2::bigint AND job_type = 'intent' AND subject_type = 'chat' AND status = 'done' AND consumed_at IS NULL
    RETURNING workspace_id, subject_id AS chat_id, covered_until, result_run_id
), r AS (
    SELECT j.*, (p.x->>'score')::int AS score, p.x->>'stage' AS stage, (p.x->>'confidence')::numeric AS confidence,
           COALESCE((p.x->>'hot')::boolean, false) AS hot, p.x->'signals' AS signals
      FROM j, (SELECT NULLIF($3::text, '')::jsonb AS x) p
     WHERE jsonb_typeof(p.x) = 'object' AND j.result_run_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM chats h WHERE h.workspace_id = j.workspace_id AND h.chat_id = j.chat_id)
       AND NOT EXISTS (SELECT 1 FROM opportunities c WHERE c.workspace_id = j.workspace_id AND c.chat_id = j.chat_id AND c.closed_at >= j.covered_until)
), cur AS (
    SELECT o.id, o.score, o.stage FROM opportunities o JOIN r ON r.workspace_id = o.workspace_id AND r.chat_id = o.chat_id WHERE o.status = 'open'
), o AS (
    INSERT INTO opportunities AS t (workspace_id, chat_id, score, stage, confidence, analyst_run_id, last_customer_message_at, hot_at)
    SELECT r.workspace_id, r.chat_id, r.score, r.stage, r.confidence, r.result_run_id, r.covered_until, CASE WHEN r.hot THEN now() END
      FROM r WHERE r.stage IS NOT NULL OR EXISTS (SELECT 1 FROM cur)
    ON CONFLICT (workspace_id, chat_id) WHERE status = 'open' DO UPDATE
       SET score = EXCLUDED.score, stage = EXCLUDED.stage, confidence = EXCLUDED.confidence, analyst_run_id = EXCLUDED.analyst_run_id,
           analyzed_at = now(), last_customer_message_at = EXCLUDED.last_customer_message_at, hot_at = COALESCE(t.hot_at, EXCLUDED.hot_at), updated_at = now()
     WHERE t.last_customer_message_at <= EXCLUDED.last_customer_message_at
    RETURNING t.workspace_id, t.id, t.status, t.score, t.stage, t.analyst_run_id
), s AS (
    INSERT INTO opportunity_signals (workspace_id, opportunity_id, analyst_run_id, kind, value, in_catalog, confidence, evidence_message_id, evidence_quote)
    SELECT o.workspace_id, o.id, o.analyst_run_id, x.kind, x.value, x.in_catalog, x.confidence, x.evidence_message_id, x.evidence_quote
      FROM o, r, jsonb_to_recordset(r.signals) AS x(kind text, value text, in_catalog boolean, confidence numeric, evidence_message_id text, evidence_quote text)
    RETURNING 1
), h AS (
    INSERT INTO opportunity_changes (workspace_id, opportunity_id, status, score, stage, changed_by, analyst_run_id)
    SELECT o.workspace_id, o.id, o.status, o.score, o.stage, 'ai', o.analyst_run_id
      FROM o LEFT JOIN cur ON cur.id = o.id
     WHERE cur.id IS NULL OR cur.score <> o.score OR cur.stage IS DISTINCT FROM o.stage
    RETURNING 1
)
SELECT (SELECT count(*) FROM j) AS consumed, (SELECT count(*) FROM o WHERE NOT EXISTS (SELECT 1 FROM cur)) AS opened,
       (SELECT count(*) FROM o WHERE EXISTS (SELECT 1 FROM cur)) AS updated, (SELECT count(*) FROM s) AS signals, (SELECT count(*) FROM h) AS changes;
