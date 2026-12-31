-- Grava as menções de uma análise e marca o job como aproveitado, na mesma transação (automação 7, D-079). Repetir não muda nada.
-- $1: workspace; $2: job; $3: JSON de vocItems ([{key, category, kind, summary, quote, message_id, said_at, confidence}]).
-- Assunto que ainda não existe entra como sugestão. O que já existe fica como está, seja qual for a decisão sobre ele.
WITH j AS (
    UPDATE analysis_jobs SET consumed_at = now(), updated_at = now()
     WHERE workspace_id = $1::text AND id = $2::bigint AND job_type = 'voc' AND subject_type = 'chat' AND status = 'done' AND consumed_at IS NULL
    RETURNING workspace_id, subject_id AS chat_id, result_run_id
), x AS (
    SELECT j.workspace_id, j.chat_id, j.result_run_id, i.*
      FROM j JOIN chats h ON h.workspace_id = j.workspace_id AND h.chat_id = j.chat_id,
           jsonb_to_recordset($3::jsonb) AS i(key text, category text, kind text, summary text, quote text, message_id text, said_at timestamptz, confidence numeric)
     WHERE j.result_run_id IS NOT NULL
), c AS ( -- DO UPDATE (e não DO NOTHING) devolve também a categoria que outra execução acabou de criar
    INSERT INTO voc_categories (workspace_id, name, name_key)
    SELECT DISTINCT ON (x.key) x.workspace_id, x.category, x.key FROM x ORDER BY x.key, x.category
    ON CONFLICT (workspace_id, name_key) DO UPDATE SET updated_at = now()
    RETURNING category_id, name_key, (xmax = 0) AS created
), i AS (
    INSERT INTO voc_items (workspace_id, chat_id, message_id, category_id, kind, summary, evidence_quote, confidence, said_at, analyst_run_id)
    SELECT x.workspace_id, x.chat_id, x.message_id, c.category_id, x.kind, x.summary, x.quote, x.confidence, x.said_at, x.result_run_id
      FROM x JOIN c ON c.name_key = x.key
    ON CONFLICT (workspace_id, message_id, category_id, kind) DO NOTHING
    RETURNING 1
)
SELECT (SELECT count(*) FROM j) AS consumed, (SELECT count(*) FROM i) AS items, (SELECT count(*) FROM c WHERE created) AS suggested;
