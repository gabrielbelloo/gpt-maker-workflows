-- Reversão da 0011. Apaga as oportunidades, os sinais e o histórico delas.
DROP TABLE opportunity_changes;
DROP TABLE opportunity_signals;
DROP TABLE opportunities;
DROP INDEX analysis_jobs_unconsumed;
ALTER TABLE analysis_jobs DROP COLUMN consumed_at;
