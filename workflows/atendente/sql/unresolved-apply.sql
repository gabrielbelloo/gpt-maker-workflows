-- Abre o caso de uma análise e marca o job como aproveitado, na mesma transação (automação 4, D-076). Um caso por atendimento.
-- $1: workspace; $2: job; $3: JSON de unresolvedCase, ou vazio (resposta expurgada). Repetir não muda nada.
WITH j AS (
    UPDATE analysis_jobs SET consumed_at = now(), updated_at = now()
     WHERE workspace_id = $1::text AND id = $2::bigint AND job_type = 'unresolved' AND subject_type = 'interaction' AND status = 'done' AND consumed_at IS NULL
    RETURNING workspace_id, subject_id, result_run_id
), k AS (
    INSERT INTO cases (workspace_id, case_type, subject_type, subject_id, chat_id, severity, signals, topic, justification, evidence, repeats_subject_id, analyst_run_id)
    SELECT j.workspace_id, 'unresolved', 'interaction', j.subject_id, i.chat_id, p.x->>'severity', ARRAY(SELECT jsonb_array_elements_text(p.x->'signals')),
           p.x->>'topic', p.x->>'justification', p.x->'evidence', p.x->>'repeats', j.result_run_id
      FROM j
      JOIN interactions i ON i.workspace_id = j.workspace_id AND i.interaction_id = j.subject_id
      JOIN chats h ON h.workspace_id = i.workspace_id AND h.chat_id = i.chat_id,
           (SELECT NULLIF($3::text, '')::jsonb AS x) p
     WHERE (p.x->>'open')::boolean AND j.result_run_id IS NOT NULL
    ON CONFLICT (workspace_id, case_type, subject_id) DO NOTHING
    RETURNING workspace_id, id, status
), h AS (
    INSERT INTO case_changes (workspace_id, case_id, status, changed_by) SELECT workspace_id, id, status, 'ai' FROM k
    RETURNING 1
)
SELECT (SELECT count(*) FROM j) AS consumed, (SELECT count(*) FROM k) AS opened, (SELECT count(*) FROM h) AS changes;
