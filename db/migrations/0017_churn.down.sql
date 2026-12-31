-- Reversão da 0017: apaga os casos de churn, com o histórico e as decisões, e volta cases ao que era na 0014.
DELETE FROM cases WHERE case_type = 'churn';
ALTER TABLE case_changes DROP COLUMN severity;
DROP INDEX cases_churn_active;
ALTER TABLE cases
    DROP CONSTRAINT cases_churn_fields,
    DROP CONSTRAINT cases_unresolved_fields,
    DROP CONSTRAINT cases_case_type_check,
    DROP CONSTRAINT cases_status_check,
    DROP CONSTRAINT cases_signals_check,
    DROP COLUMN last_signal_at,
    ALTER COLUMN subject_type SET NOT NULL,
    ALTER COLUMN subject_id SET NOT NULL,
    ALTER COLUMN analyst_run_id SET NOT NULL,
    ADD CONSTRAINT cases_case_type_check CHECK (case_type IN ('unresolved')),
    ADD CONSTRAINT cases_status_check CHECK (status IN ('open', 'in_progress', 'resolved', 'false_positive')),
    ADD CONSTRAINT cases_signals_check CHECK (cardinality(signals) > 0 AND signals <@
        ARRAY['unanswered', 'dissatisfaction', 'closed_pending', 'no_human_reply', 'returned', 'no_solution']);
