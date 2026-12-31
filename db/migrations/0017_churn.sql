-- 0017: risco de churn em cases (automação 21, D-080). Reversão: 0017_churn.down.sql

-- Um caso de churn é de uma pessoa, não de um atendimento: não tem subject. O identificador do chat contém o telefone e só pode
-- ficar em chat_id, que acompanha a troca da retenção (D-064).
ALTER TABLE cases
    ALTER COLUMN subject_type DROP NOT NULL,
    ALTER COLUMN subject_id DROP NOT NULL,
    ALTER COLUMN analyst_run_id DROP NOT NULL,               -- os sinais podem vir só do banco
    ADD COLUMN last_signal_at timestamptz,                   -- churn: quando o cliente deu o último sinal
    DROP CONSTRAINT cases_case_type_check,
    DROP CONSTRAINT cases_status_check,
    DROP CONSTRAINT cases_signals_check,
    ADD CONSTRAINT cases_case_type_check CHECK (case_type IN ('unresolved', 'churn')),
    -- lost: o cliente saiu; expired: ficou sem sinal novo e o sistema fechou (decided_by = 'auto').
    ADD CONSTRAINT cases_status_check CHECK (status IN ('open', 'in_progress', 'resolved', 'false_positive')
        OR (case_type = 'churn' AND status IN ('lost', 'expired'))),
    ADD CONSTRAINT cases_signals_check CHECK (cardinality(signals) > 0 AND signals <@ CASE case_type
        WHEN 'churn' THEN ARRAY['leaving', 'thinking', 'competitor', 'billing', 'mood_drop', 'repeated_complaints', 'open_case', 'open_cases', 'contact_drop']
        ELSE ARRAY['unanswered', 'dissatisfaction', 'closed_pending', 'no_human_reply', 'returned', 'no_solution'] END),
    ADD CONSTRAINT cases_unresolved_fields CHECK (case_type <> 'unresolved'
        OR (subject_type IS NOT NULL AND subject_id IS NOT NULL AND analyst_run_id IS NOT NULL AND last_signal_at IS NULL)),
    ADD CONSTRAINT cases_churn_fields CHECK (case_type <> 'churn'
        OR (subject_type IS NULL AND subject_id IS NULL AND last_signal_at IS NOT NULL AND severity IN ('medium', 'high')));

-- Um caso de churn ativo por conversa; por pessoa, quem garante é churn-apply.sql.
CREATE UNIQUE INDEX cases_churn_active ON cases (workspace_id, chat_id) WHERE case_type = 'churn' AND status IN ('open', 'in_progress');

ALTER TABLE case_changes ADD COLUMN severity text CHECK (severity IN ('low', 'medium', 'high')); -- churn: o risco depois da mudança
