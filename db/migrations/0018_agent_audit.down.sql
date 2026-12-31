-- Reversão da 0018: apaga as recomendações, as decisões sobre elas, os textos guardados e as análises de agentes.
DROP TABLE audit_recommendations;
DROP TABLE agent_snapshots;
DELETE FROM analyst_runs WHERE job_id IN (SELECT id FROM analysis_jobs WHERE subject_type = 'agent');
DELETE FROM analysis_jobs WHERE subject_type = 'agent';
ALTER TABLE analysis_jobs
    DROP CONSTRAINT analysis_jobs_subject_type_check,
    ADD CONSTRAINT analysis_jobs_subject_type_check CHECK (subject_type IN ('chat', 'interaction'));
