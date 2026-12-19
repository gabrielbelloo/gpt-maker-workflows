-- 0003: eventos recebidos por webhook (brutos) e eventos de atendimento normalizados.
-- Contrato dos webhooks ainda sem amostra real: o bruto é guardado para reprocessar quando o contrato mudar.

-- Evento bruto, um por entrega aceita (segredo válido = cliente conhecido).
-- status: pending → processing → processed | retry → ... | failed | rejected (contrato/agente inválido, guardado para análise).
CREATE TABLE inbound_events (
    id              bigserial   PRIMARY KEY,
    workspace_id    text        NOT NULL REFERENCES tenants (workspace_id),
    event_type      text        NOT NULL,              -- chave do GPT Maker (onNewMessage, onFinishInteraction, ...)
    dedupe_key      text        NOT NULL,              -- ID nativo do evento ou hash do corpo
    payload         jsonb       NOT NULL,              -- corpo recebido (apagado após 12 meses)
    headers         jsonb,                             -- só cabeçalhos não sensíveis
    received_at     timestamptz NOT NULL DEFAULT now(),
    status          text        NOT NULL DEFAULT 'pending'
                                CHECK (status IN ('pending', 'processing', 'processed', 'retry', 'failed', 'rejected')),
    attempts        integer     NOT NULL DEFAULT 0,
    next_attempt_at timestamptz,
    locked_until    timestamptz,
    processed_at    timestamptz,
    error           text,                              -- mascarado
    duplicates      integer     NOT NULL DEFAULT 0,    -- entregas repetidas da mesma chave
    UNIQUE (workspace_id, dedupe_key)
);
CREATE INDEX inbound_events_workspace_received ON inbound_events (workspace_id, received_at);
CREATE INDEX inbound_events_queue ON inbound_events (workspace_id, received_at)
    WHERE status IN ('pending', 'retry', 'processing');

-- Eventos de atendimento (início, primeiro atendimento, transferência, fim), na ordem em que ocorreram.
CREATE TABLE interaction_events (
    id               bigserial   PRIMARY KEY,
    workspace_id     text        NOT NULL REFERENCES tenants (workspace_id),
    dedupe_key       text        NOT NULL,
    inbound_event_id bigint      REFERENCES inbound_events (id) ON DELETE SET NULL,
    event_type       text        NOT NULL,
    interaction_id   text,                              -- ausente em onTransfer (referência)
    context_id       text,
    agent_id         text,
    channel_id       text,
    occurred_at      timestamptz,                       -- data do evento quando o payload traz; senão recebimento
    received_at      timestamptz NOT NULL,
    details          jsonb,                             -- campos do evento sem contato (protocolo, categoria, resumo...)
    UNIQUE (workspace_id, dedupe_key)
);
CREATE INDEX interaction_events_workspace_interaction ON interaction_events (workspace_id, interaction_id, occurred_at);
CREATE INDEX interaction_events_workspace_context ON interaction_events (workspace_id, context_id, occurred_at);
