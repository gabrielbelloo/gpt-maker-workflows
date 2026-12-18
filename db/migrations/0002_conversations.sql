-- 0002_conversations: contatos, chats, mensagens e atendimentos (CORE, incremento 2.3).
-- Preenchidas pela sincronização com a API (2.3) e, depois, pela ingestão de webhooks (2.4).
-- Sem chave estrangeira entre conversas: eventos podem chegar fora de ordem (mensagem antes do chat).
-- Reversão: 0002_conversations.down.sql

-- Contato do GPT Maker (contactId). A identidade única (automação 15) fica em outra tabela.
CREATE TABLE contacts (
    workspace_id  text        NOT NULL REFERENCES tenants (workspace_id),
    contact_id    text        NOT NULL,
    name          text,
    phone_e164    text,                               -- só dígitos com "+"; formato de origem é hipótese
    email         text,
    first_seen_at timestamptz,
    last_seen_at  timestamptz,
    updated_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, contact_id)
);

CREATE TABLE chats (
    workspace_id        text        NOT NULL REFERENCES tenants (workspace_id),
    chat_id             text        NOT NULL,
    context_id          text,                         -- extraído do chat da API ("public-api-<agente>-<contextId>") ou do webhook
    agent_id            text,
    channel_id          text,
    contact_id          text,
    chat_type           text,                         -- API / WIDGET / Z_API / WHATSAPP...
    is_synthetic        boolean     NOT NULL DEFAULT false,   -- analistas e laboratório: fora das análises
    human_talk          boolean,
    finished            boolean,
    created_at          timestamptz,
    last_message_at     timestamptz,                  -- "time" da API: última atividade
    last_message_id     text,
    messages_synced_at  timestamptz,                  -- last_message_at já coberto pelas mensagens gravadas
    messages_sync_attempts integer  NOT NULL DEFAULT 0,  -- falhas seguidas ao buscar mensagens
    messages_sync_next_at  timestamptz,               -- espera antes de tentar de novo (backoff)
    synced_at           timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, chat_id)
);
CREATE INDEX chats_workspace_last_message ON chats (workspace_id, last_message_at);
CREATE INDEX chats_messages_pending ON chats (workspace_id, last_message_at)
    WHERE messages_synced_at IS NULL OR messages_synced_at < last_message_at;

CREATE TABLE messages (
    workspace_id  text        NOT NULL REFERENCES tenants (workspace_id),
    message_id    text        NOT NULL,
    chat_id       text        NOT NULL,
    role          text,                               -- user / assistant / system
    message_type  text,                               -- TEXT / NOTIFICATION / mídia
    text          text,                               -- apagado após 12 meses (retenção)
    media         jsonb,
    sent_at       timestamptz,
    sequence      integer,
    agent_id      text,
    human_user_id text,                               -- atendente humano que enviou
    has_error     boolean,
    from_ad       boolean,                            -- só pelo webhook (automação 8)
    referral      jsonb,
    source        text        NOT NULL CHECK (source IN ('api', 'webhook')),
    received_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, message_id)
);
CREATE INDEX messages_workspace_chat_sent ON messages (workspace_id, chat_id, sent_at);
CREATE INDEX messages_workspace_sent ON messages (workspace_id, sent_at);

-- Atendimento (interaction): ciclo RUNNING/WAITING/RESOLVED de um chat.
CREATE TABLE interactions (
    workspace_id   text        NOT NULL REFERENCES tenants (workspace_id),
    interaction_id text        NOT NULL,
    chat_id        text,
    agent_id       text,
    contact_id     text,
    channel_type   text,
    protocol       text,
    status         text,
    start_at       timestamptz,
    transfer_at    timestamptz,
    resolved_at    timestamptz,
    human_user_id  text,
    category_id    text,
    category_name  text,
    observation    text,
    synced_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, interaction_id)
);
CREATE INDEX interactions_workspace_start ON interactions (workspace_id, start_at);
CREATE INDEX interactions_workspace_chat ON interactions (workspace_id, chat_id);
CREATE INDEX interactions_open ON interactions (workspace_id, start_at) WHERE status IN ('RUNNING', 'WAITING');

-- Trava por cliente: impede duas sincronizações do mesmo workspace ao mesmo tempo.
-- Expira sozinha (locked_until) se a execução morrer.
CREATE TABLE sync_locks (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    lock_name    text        NOT NULL,
    locked_until timestamptz NOT NULL,
    PRIMARY KEY (workspace_id, lock_name)
);
