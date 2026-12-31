-- 0015: tipo das notificações da conversa e nome dos atendentes (automação 18, D-078). Reversão: 0015_bottlenecks.down.sql

-- conversationNotificationType da API (confirmado por teste, não documentado): TRANSFER_QUEUE (foi para a fila humana),
-- START_INTERACTION_HUMAN (uma pessoa assumiu), TRANSFER_AGENT (voltou ao agente)... Nulo nas mensagens comuns e nas lidas antes desta migração.
ALTER TABLE messages ADD COLUMN notification_type text CHECK (notification_type ~ '^[A-Z_]{1,60}$');

-- Pessoas da empresa que atendem: o nome só serve para os indicadores por atendente. Sai na retenção (12 meses sem atender).
CREATE TABLE attendants (
    workspace_id  text        NOT NULL REFERENCES tenants (workspace_id),
    human_user_id text        NOT NULL,                 -- messages.human_user_id
    name          text        NOT NULL,
    last_seen_at  timestamptz NOT NULL,                 -- mensagem mais recente dela
    PRIMARY KEY (workspace_id, human_user_id)
);
CREATE INDEX attendants_retention ON attendants (last_seen_at);
