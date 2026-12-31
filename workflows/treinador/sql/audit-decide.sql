-- Aplica o status que uma pessoa marcou na aba "Auditoria de agentes" (automação 24, D-082). $1: workspace; $2: JSON [{id, decision, by}].
-- Devolve os IDs alterados; repetir não muda nada. A que não aparece mais não recebe status: não há o que decidir. Nada é alterado no agente.
WITH d AS (
    SELECT DISTINCT ON (x.id) x.id, x.decision, left(x.by, 100) AS who FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, by text)
     WHERE x.decision IN ('open', 'applied', 'dismissed') AND COALESCE(btrim(x.by), '') <> ''
), u AS (
    UPDATE audit_recommendations r SET status = d.decision, decided_by = d.who, decided_at = now(), updated_at = now(), reopened_at = NULL
      FROM d WHERE r.workspace_id = $1::text AND r.id = d.id AND r.status <> 'gone' AND r.status <> d.decision
    RETURNING r.id
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(id::text ORDER BY id) FROM u), '[]'::jsonb) AS applied;
