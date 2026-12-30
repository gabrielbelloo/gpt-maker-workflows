-- Aplica o status marcado por uma pessoa na planilha (automação 4, D-076). $1: workspace; $2: JSON [{id, decision, by}].
-- Devolve os IDs alterados; repetir não muda nada.
WITH d AS (
    SELECT DISTINCT ON (x.id) x.id, x.decision, left(x.by, 100) AS who FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, by text)
     WHERE x.decision IN ('open', 'in_progress', 'resolved', 'false_positive') AND COALESCE(btrim(x.by), '') <> ''
), u AS (
    UPDATE cases c SET status = d.decision, decided_by = d.who, decided_at = now(), updated_at = now()
      FROM d WHERE c.workspace_id = $1::text AND c.id = d.id AND c.case_type = 'unresolved' AND c.status <> d.decision
    RETURNING c.workspace_id, c.id, c.status, d.who
), h AS (
    INSERT INTO case_changes (workspace_id, case_id, status, changed_by) SELECT workspace_id, id, status, who FROM u
    RETURNING 1
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(id::text ORDER BY id) FROM u), '[]'::jsonb) AS applied, (SELECT count(*) FROM h) AS changes;
