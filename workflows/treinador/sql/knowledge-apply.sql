-- Aplica uma análise da automação 9 numa transação só (D-083). $1: workspace; $2: JSON
--   agrupamento: {job_id, groups: [{group_id ou null, label, questions: [id]}]}
--   rascunho:    {job_id, suggestion: {run_id, cause, explanation, draft_text, sources, creates_training}}
-- O job é consumido junto: aplicar de novo não muda nada. Rascunho de grupo encerrado, ou que já recebeu o texto de uma pessoa depois do pedido,
-- é só dado como lido. Um rascunho novo cancela o pedido anterior que ainda esperava decisão.
WITH p AS MATERIALIZED (
    SELECT $1::text AS workspace_id, x.* FROM jsonb_to_record($2::jsonb) AS x(job_id bigint, groups jsonb, suggestion jsonb)
), job AS (
    UPDATE analysis_jobs j SET consumed_at = now() FROM p
     WHERE j.workspace_id = p.workspace_id AND j.id = p.job_id AND j.job_type IN ('knowledge_cluster', 'knowledge_draft') AND j.status = 'done' AND j.consumed_at IS NULL
    RETURNING j.job_type, j.subject_id, j.created_at
), g AS MATERIALIZED (
    SELECT job.subject_id AS agent_id, e.v->'questions' AS questions, left(e.v->>'label', 200) AS label,
           COALESCE((SELECT o.id FROM question_groups o WHERE o.workspace_id = p.workspace_id AND o.agent_id = job.subject_id AND o.id = (e.v->>'group_id')::bigint),
                    nextval(pg_get_serial_sequence('question_groups', 'id'))) AS id
      FROM p, job, jsonb_array_elements(p.groups) AS e(v) WHERE job.job_type = 'knowledge_cluster'
), created AS (
    INSERT INTO question_groups (id, workspace_id, agent_id, label)
    SELECT g.id, p.workspace_id, g.agent_id, g.label FROM p, g WHERE NOT EXISTS (SELECT 1 FROM question_groups o WHERE o.workspace_id = p.workspace_id AND o.id = g.id)
    RETURNING id
), put AS ( -- a idêntica que chegou depois do pedido vai junto
    UPDATE unanswered_questions u SET group_id = m.id
      FROM p, (SELECT DISTINCT ON (q.agent_id, q.question_norm) q.agent_id, q.question_norm, g.id
                 FROM p, g, jsonb_array_elements_text(g.questions) AS e(id) JOIN unanswered_questions q ON q.id = e.id::bigint
                WHERE q.workspace_id = p.workspace_id AND q.agent_id = g.agent_id AND q.group_id IS NULL ORDER BY q.agent_id, q.question_norm, g.id) m
     WHERE u.workspace_id = p.workspace_id AND u.agent_id = m.agent_id AND u.question_norm = m.question_norm AND u.group_id IS NULL
    RETURNING 1
), s AS (
    INSERT INTO knowledge_suggestions (workspace_id, group_id, author, cause, explanation, draft_text, sources, creates_training, analyst_run_id)
    SELECT p.workspace_id, o.id, 'ai', x.cause, x.explanation, x.draft_text, COALESCE(x.sources, '[]'::jsonb), COALESCE(x.creates_training, false), x.run_id
      FROM p JOIN job ON job.job_type = 'knowledge_draft'
      JOIN question_groups o ON o.workspace_id = p.workspace_id AND o.id = job.subject_id::bigint AND o.status = 'open'
     CROSS JOIN LATERAL jsonb_to_record(p.suggestion) AS x(run_id bigint, cause text, explanation text, draft_text text, sources jsonb, creates_training boolean)
     WHERE NOT EXISTS (SELECT 1 FROM knowledge_suggestions k WHERE k.workspace_id = o.workspace_id AND k.group_id = o.id AND k.author = 'person' AND k.created_at > job.created_at)
    RETURNING id, workspace_id, group_id
), old AS (
    UPDATE external_actions a SET status = 'cancelled', error = 'training_replaced', updated_at = now()
      FROM s JOIN knowledge_suggestions k ON k.workspace_id = s.workspace_id AND k.group_id = s.group_id AND k.id <> s.id
     WHERE a.workspace_id = k.workspace_id AND a.id = k.action_id AND a.status IN ('pending_approval', 'approved')
    RETURNING 1
)
SELECT (SELECT count(*) FROM job) AS consumed, (SELECT count(*) FROM created) AS groups_created, (SELECT count(*) FROM put) AS grouped, (SELECT count(*) FROM s) AS suggestions, (SELECT count(*) FROM old) AS replaced;
