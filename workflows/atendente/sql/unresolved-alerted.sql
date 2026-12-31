-- Marca os casos cujo alerta já foi pedido (automações 4 e 21, D-076 e D-080). $1: JSON [{workspace_id, case_id}].
WITH u AS (
    UPDATE cases c SET alerted_at = now(), updated_at = now()
      FROM jsonb_to_recordset($1::jsonb) AS x(workspace_id text, case_id bigint)
     WHERE c.workspace_id = x.workspace_id AND c.id = x.case_id AND c.alerted_at IS NULL
    RETURNING 1
)
SELECT count(*) AS marked FROM u;
