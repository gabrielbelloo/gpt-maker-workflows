-- 0005: ações externas (escritas fora do banco do projeto) com aprovação e idempotência (D-009, D-047, D-056).
-- Uma linha = um efeito externo a produzir uma única vez. O executor manda ao serviço exatamente o
-- `payload` gravado aqui (nunca o que vier de planilha ou de quem pediu depois).
CREATE TABLE external_actions (
    id                bigserial   PRIMARY KEY,
    workspace_id      text        NOT NULL REFERENCES tenants (workspace_id),
    action_type       text        NOT NULL CHECK (action_type IN ('alert', 'send_message', 'create_training', 'crm_write')),
    source            text        NOT NULL CHECK (source ~ '^[a-z0-9_:.-]{1,60}$'),  -- quem pediu: core:teste, a14:anomalia...
    idempotency_key   text        NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200),
    payload           jsonb       NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND payload ?& ARRAY['method', 'path', 'body']),
    payload_hash      text        NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
    summary           text        CHECK (length(summary) <= 500),                   -- o que a pessoa vê ao aprovar
    requires_approval boolean     NOT NULL,
    status            text        NOT NULL
                                  -- executing: reivindicada pelo executor; sending: o cliente CORE venceu a marcação e vai
                                  -- fazer o HTTP (só uma chamada vence). Trava vencida em executing volta para a fila;
                                  -- em sending vira uncertain (pode ter sido enviada).
                                  CHECK (status IN ('pending_approval', 'approved', 'executing', 'sending', 'executed', 'failed',
                                                    'rejected', 'expired', 'uncertain', 'suppressed')),
    approved_by       text,
    approved_at       timestamptz,
    decision_note     text,
    attempts          integer     NOT NULL DEFAULT 0,
    claim_token       text,                                                         -- da reivindicação atual; o cliente exige o mesmo
    locked_until      timestamptz,
    executed_at       timestamptz,
    result            jsonb,                                                        -- resposta resumida, mascarada
    error             text,                                                         -- mascarado
    expires_at        timestamptz NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, idempotency_key),
    -- Só alerta interno dispensa aprovação (D-007, D-009); o resto passa por uma pessoa.
    CHECK (requires_approval OR action_type = 'alert'),
    -- Aprovada, em execução ou executada exige registro de quem aprovou.
    CHECK (status NOT IN ('approved', 'executing', 'sending', 'executed', 'uncertain') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
    -- Aprovação pela política ('policy:...') só vale para alerta sem exigência de aprovação.
    CHECK (approved_by IS NULL OR approved_by NOT LIKE 'policy:%' OR (action_type = 'alert' AND NOT requires_approval))
);
CREATE INDEX external_actions_queue ON external_actions (workspace_id, status, created_at) WHERE status IN ('pending_approval', 'approved', 'executing', 'sending');
CREATE INDEX external_actions_ws ON external_actions (workspace_id, action_type, created_at);
COMMENT ON TABLE external_actions IS 'Escritas externas com aprovação e idempotência. payload contém dados pessoais (telefone, texto): retenção de 12 meses (2.7).';
