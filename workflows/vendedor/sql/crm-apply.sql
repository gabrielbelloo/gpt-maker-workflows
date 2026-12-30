-- Grava o que a IA extraiu e marca a análise como aproveitada, na mesma transação (automação 16, D-074).
-- $1: workspace; $2: job; $3: JSON de crmPlan ({opportunity_id, writes, suggestions}), ou vazio (nada a gravar).
-- As análises mais velhas da mesma conversa saem da fila junto. Repetir não muda nada.
-- Campo de pessoa não é trocado nem se o plano pedir: a trava está aqui, não só na lógica.
WITH j AS (
    UPDATE analysis_jobs a SET consumed_at = now(), updated_at = now()
      FROM analysis_jobs b
     WHERE b.workspace_id = $1::text AND b.id = $2::bigint AND b.job_type = 'crm_extract' AND b.subject_type = 'chat' AND b.status = 'done' AND b.consumed_at IS NULL
       AND a.workspace_id = b.workspace_id AND a.job_type = b.job_type AND a.subject_type = b.subject_type AND a.subject_id = b.subject_id
       AND a.status = 'done' AND a.consumed_at IS NULL AND a.covered_until <= b.covered_until
    RETURNING a.id, a.workspace_id, a.subject_id AS chat_id, a.result_run_id
), o AS (
    SELECT o.workspace_id, o.id, j.result_run_id, p.x
      FROM j, (SELECT NULLIF($3::text, '')::jsonb AS x) p, opportunities o
     WHERE j.id = $2::bigint AND j.result_run_id IS NOT NULL AND jsonb_typeof(p.x) = 'object'
       AND o.workspace_id = j.workspace_id AND o.chat_id = j.chat_id AND o.id = (p.x->>'opportunity_id')::bigint AND o.status = 'open'
), old AS (
    SELECT f.opportunity_id, f.field, f.value FROM commercial_fields f JOIN o ON o.workspace_id = f.workspace_id AND o.id = f.opportunity_id
), w AS (
    INSERT INTO commercial_fields AS t (workspace_id, opportunity_id, field, value, source, confidence, evidence_message_id, evidence_quote, said_at, updated_by)
    SELECT o.workspace_id, o.id, x.field, x.value, 'ai', x.confidence, x.evidence_message_id, x.evidence_quote, x.said_at, 'ai'
      FROM o, jsonb_to_recordset(o.x->'writes') AS x(field text, value text, confidence numeric, evidence_message_id text, evidence_quote text, said_at timestamptz)
    ON CONFLICT (workspace_id, opportunity_id, field) DO UPDATE
       SET value = EXCLUDED.value, source = 'ai', confidence = EXCLUDED.confidence, evidence_message_id = EXCLUDED.evidence_message_id,
           evidence_quote = EXCLUDED.evidence_quote, said_at = EXCLUDED.said_at, updated_by = 'ai', updated_at = now(), purged_at = NULL
     WHERE t.source = 'ai' OR t.purged_at IS NOT NULL
    RETURNING t.workspace_id, t.opportunity_id, t.field, t.value, t.confidence, t.evidence_message_id
), h AS (
    INSERT INTO commercial_field_changes (workspace_id, opportunity_id, field, value_before, value_after, source, changed_by, confidence, evidence_message_id, analyst_run_id)
    SELECT w.workspace_id, w.opportunity_id, w.field, old.value, w.value, 'ai', 'ai', w.confidence, w.evidence_message_id, o.result_run_id
      FROM w JOIN o ON o.id = w.opportunity_id LEFT JOIN old ON old.field = w.field
    RETURNING 1
), sup AS (
    -- O campo ganhou um valor confiável: a sugestão que esperava decisão perdeu o sentido.
    UPDATE commercial_suggestions s SET status = 'superseded', decided_by = 'ai', decided_at = now()
      FROM w WHERE s.workspace_id = w.workspace_id AND s.opportunity_id = w.opportunity_id AND s.field = w.field AND s.status = 'pending'
    RETURNING 1
), s AS (
    -- Uma sugestão pendente por campo: a nova ocupa o lugar da anterior.
    INSERT INTO commercial_suggestions AS t (workspace_id, opportunity_id, field, value, confidence, evidence_message_id, evidence_quote, said_at, analyst_run_id)
    SELECT o.workspace_id, o.id, x.field, x.value, x.confidence, x.evidence_message_id, x.evidence_quote, x.said_at, o.result_run_id
      FROM o, jsonb_to_recordset(o.x->'suggestions') AS x(field text, value text, confidence numeric, evidence_message_id text, evidence_quote text, said_at timestamptz)
    ON CONFLICT (workspace_id, opportunity_id, field) WHERE status = 'pending' DO UPDATE
       SET value = EXCLUDED.value, confidence = EXCLUDED.confidence, evidence_message_id = EXCLUDED.evidence_message_id, evidence_quote = EXCLUDED.evidence_quote,
           said_at = EXCLUDED.said_at, analyst_run_id = EXCLUDED.analyst_run_id, created_at = now()
    RETURNING 1
)
SELECT (SELECT count(*) FROM j) AS consumed, (SELECT count(*) FROM w) AS written, (SELECT count(*) FROM h) AS changes,
       (SELECT count(*) FROM s) AS suggested, (SELECT count(*) FROM sup) AS superseded;
