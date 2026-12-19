-- Reversão de 0004_analysis.
DROP TABLE analyst_runs;
DROP TABLE analysis_jobs;
ALTER TABLE tenants DROP COLUMN analysis_host;
