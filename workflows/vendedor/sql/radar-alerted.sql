-- Marca as etapas cujo alerta já foi pedido (automação 1, D-073). $1: JSON [{workspace_id, opportunity_id, stage}].
WITH u AS (
    UPDATE opportunities o SET alerted_stages = array_append(o.alerted_stages, x.stage), updated_at = now()
      FROM jsonb_to_recordset($1::jsonb) AS x(workspace_id text, opportunity_id bigint, stage text)
     WHERE o.workspace_id = x.workspace_id AND o.id = x.opportunity_id AND NOT (x.stage = ANY (o.alerted_stages))
    RETURNING 1
)
SELECT count(*) AS marked FROM u;
