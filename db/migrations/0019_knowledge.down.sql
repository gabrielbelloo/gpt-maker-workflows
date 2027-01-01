-- Reversão da 0019: apaga as perguntas registradas, os grupos, as sugestões, os textos das fontes e as análises deles.
-- Os pedidos de treinamento já feitos ficam em external_actions (auditoria).
DROP FUNCTION knowledge_context(text, bigint);
DROP FUNCTION knowledge_groups(text, text, timestamptz);
DROP FUNCTION knowledge_batch(text, text, timestamptz);
DROP TABLE knowledge_texts;
DROP FUNCTION knowledge_words(text);
DROP TABLE knowledge_sources;
DROP TABLE knowledge_suggestions;
DROP TABLE unanswered_questions;
DROP TABLE question_groups;
DELETE FROM analyst_runs WHERE job_id IN (SELECT id FROM analysis_jobs WHERE subject_type = 'question_group' OR job_type = 'knowledge_cluster');
DELETE FROM analysis_jobs WHERE subject_type = 'question_group' OR job_type = 'knowledge_cluster';
ALTER TABLE analysis_jobs
    DROP CONSTRAINT analysis_jobs_subject_type_check,
    ADD CONSTRAINT analysis_jobs_subject_type_check CHECK (subject_type IN ('chat', 'interaction', 'agent'));
