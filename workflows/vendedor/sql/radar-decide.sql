-- Aplica o resultado marcado por uma pessoa na planilha (automação 1, D-073). $1: workspace; $2: JSON [{id, decision: won|lost|open, by}].
-- Reabrir só vale se o chat não tem outra oportunidade aberta. Devolve os IDs alterados; repetir não muda nada.
WITH d AS (
    SELECT o.workspace_id, o.id, x.decision, left(x.by, 100) AS who,
           row_number() OVER (PARTITION BY o.chat_id, x.decision = 'open' ORDER BY o.id DESC) AS n
      FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, by text)
      JOIN opportunities o ON o.workspace_id = $1::text AND o.id = x.id
     WHERE x.decision IN ('won', 'lost', 'open') AND o.status <> x.decision AND COALESCE(btrim(x.by), '') <> ''
       AND (x.decision <> 'open' OR NOT EXISTS (SELECT 1 FROM opportunities a WHERE a.workspace_id = o.workspace_id AND a.chat_id = o.chat_id AND a.status = 'open'))
), u AS (
    UPDATE opportunities o
       SET status = d.decision, closed_by = CASE WHEN d.decision <> 'open' THEN d.who END, closed_at = CASE WHEN d.decision <> 'open' THEN now() END, updated_at = now()
      FROM d WHERE o.workspace_id = d.workspace_id AND o.id = d.id AND (d.decision <> 'open' OR d.n = 1)
    RETURNING o.workspace_id, o.id, o.status, o.score, o.stage, d.who
), h AS (
    INSERT INTO opportunity_changes (workspace_id, opportunity_id, status, score, stage, changed_by)
    SELECT workspace_id, id, status, score, stage, who FROM u
    RETURNING 1
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(id::text ORDER BY id) FROM u), '[]'::jsonb) AS applied, (SELECT count(*) FROM h) AS changes;
