-- Aplica o status que uma pessoa marcou na aba "Retenção de clientes" (automação 21, D-080). $1: workspace; $2: JSON [{id, decision, by}].
-- Devolve os IDs alterados; repetir não muda nada. Um caso fechado só volta se a pessoa não tiver outro ativo.
WITH d AS (
    SELECT DISTINCT ON (x.id) x.id, x.decision, left(x.by, 100) AS who FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, by text)
     WHERE x.decision IN ('open', 'in_progress', 'resolved', 'lost', 'false_positive') AND COALESCE(btrim(x.by), '') <> ''
), k AS MATERIALIZED (
    SELECT c.id, c.status IN ('open', 'in_progress') AS active, w.person_key
      FROM cases c JOIN chat_people w ON w.workspace_id = c.workspace_id AND w.chat_id = c.chat_id
     WHERE c.workspace_id = $1::text AND c.case_type = 'churn'
), q AS (
    SELECT d.id, d.decision, d.who, k.person_key, NOT k.active AND d.decision IN ('open', 'in_progress') AS back FROM d JOIN k ON k.id = d.id
), u AS (
    UPDATE cases c SET status = q.decision, decided_by = q.who, decided_at = now(), updated_at = now()
      FROM q WHERE c.workspace_id = $1::text AND c.id = q.id AND c.case_type = 'churn' AND c.status <> q.decision
       AND (NOT q.back OR (NOT EXISTS (SELECT 1 FROM k WHERE k.person_key = q.person_key AND k.active)
                       AND NOT EXISTS (SELECT 1 FROM q o WHERE o.back AND o.person_key = q.person_key AND o.id < q.id)))
    RETURNING c.workspace_id, c.id, c.status, c.severity, q.who
), h AS (
    INSERT INTO case_changes (workspace_id, case_id, status, severity, changed_by) SELECT workspace_id, id, status, severity, who FROM u
    RETURNING 1
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(id::text ORDER BY id) FROM u), '[]'::jsonb) AS applied, (SELECT count(*) FROM h) AS changes;
