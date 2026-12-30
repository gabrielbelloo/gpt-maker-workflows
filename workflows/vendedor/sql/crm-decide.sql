-- Aplica as decisões de pessoas da aba "CRM" (automação 16, D-074). $1: workspace;
-- $2: JSON [{id, opportunity_id, field, decision: accept|reject|correct|clear, value, by, suggestion_id, suggestion}].
-- Aceitar e recusar só valem para a sugestão que a pessoa viu (mesmo id e mesmo texto). O campo passa a ser da pessoa.
-- Devolve os IDs aplicados; repetir não muda nada.
WITH d AS (
    SELECT o.workspace_id, x.id, o.id AS opportunity_id, x.field, x.decision, left(btrim(x.by), 100) AS who, s.id AS suggestion_id, f.value AS value_before,
           CASE x.decision WHEN 'accept' THEN s.value WHEN 'correct' THEN left(btrim(x.value), 500) END AS value_after,
           CASE WHEN x.decision = 'accept' THEN s.confidence END AS confidence, CASE WHEN x.decision = 'accept' THEN s.evidence_message_id END AS evidence_message_id,
           CASE WHEN x.decision = 'accept' THEN s.evidence_quote END AS evidence_quote, CASE WHEN x.decision = 'accept' THEN s.said_at END AS said_at
      FROM jsonb_to_recordset($2::jsonb) AS x(id text, opportunity_id bigint, field text, decision text, value text, by text, suggestion_id bigint, suggestion text)
      JOIN opportunities o ON o.workspace_id = $1::text AND o.id = x.opportunity_id AND o.status = 'open'
      LEFT JOIN commercial_fields f ON f.workspace_id = o.workspace_id AND f.opportunity_id = o.id AND f.field = x.field
      LEFT JOIN commercial_suggestions s ON s.workspace_id = o.workspace_id AND s.opportunity_id = o.id AND s.field = x.field AND s.status = 'pending'
     WHERE x.field IN ('product', 'need', 'budget', 'deadline', 'objections', 'commitments') AND COALESCE(btrim(x.by), '') <> ''
       AND ((x.decision IN ('accept', 'reject') AND s.id = x.suggestion_id AND s.value = x.suggestion)
            OR (x.decision = 'correct' AND COALESCE(btrim(x.value), '') <> '' AND (f.source IS DISTINCT FROM 'human' OR f.value IS DISTINCT FROM btrim(x.value) OR s.id IS NOT NULL))
            OR (x.decision = 'clear' AND f.value IS NOT NULL))
), w AS (
    INSERT INTO commercial_fields AS t (workspace_id, opportunity_id, field, value, source, confidence, evidence_message_id, evidence_quote, said_at, updated_by)
    SELECT workspace_id, opportunity_id, field, value_after, 'human', confidence, evidence_message_id, evidence_quote, said_at, who FROM d WHERE decision <> 'reject'
    ON CONFLICT (workspace_id, opportunity_id, field) DO UPDATE
       SET value = EXCLUDED.value, source = 'human', confidence = EXCLUDED.confidence, evidence_message_id = EXCLUDED.evidence_message_id,
           evidence_quote = EXCLUDED.evidence_quote, said_at = EXCLUDED.said_at, updated_by = EXCLUDED.updated_by, updated_at = now(), purged_at = NULL
    RETURNING 1
), h AS (
    INSERT INTO commercial_field_changes (workspace_id, opportunity_id, field, value_before, value_after, source, changed_by, confidence, evidence_message_id)
    SELECT workspace_id, opportunity_id, field, value_before, value_after, 'human', who, confidence, evidence_message_id FROM d WHERE decision <> 'reject'
    RETURNING 1
), s AS (
    UPDATE commercial_suggestions t SET status = CASE d.decision WHEN 'accept' THEN 'accepted' WHEN 'reject' THEN 'rejected' ELSE 'superseded' END, decided_by = d.who, decided_at = now()
      FROM d WHERE t.workspace_id = d.workspace_id AND t.id = d.suggestion_id AND d.decision <> 'clear'
    RETURNING 1
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(id ORDER BY id) FROM d), '[]'::jsonb) AS applied,
       (SELECT count(*) FROM h) AS changes, (SELECT count(*) FROM s) AS suggestions_closed;
