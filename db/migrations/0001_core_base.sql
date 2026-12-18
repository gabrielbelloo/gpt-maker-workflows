-- 0001_core_base: cadastro de clientes, configuração, agentes, canais,
-- marcas d'água da sincronização e falhas de processamento (CORE, incremento 2.1).
-- Reversão: 0001_core_base.down.sql

-- Cliente = workspace GPT Maker.
CREATE TABLE tenants (
    workspace_id        text        PRIMARY KEY,
    name                text        NOT NULL,
    status              text        NOT NULL DEFAULT 'active'
                                    CHECK (status IN ('active', 'paused', 'disabled')),
    webhook_secret_hash text        UNIQUE,          -- sha256 do segredo da URL; nulo até configurar webhooks
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Configuração versionada por cliente; só uma versão ativa por vez.
CREATE TABLE tenant_configs (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    version      integer     NOT NULL CHECK (version > 0),
    config       jsonb       NOT NULL
                             CHECK (jsonb_typeof(config) = 'object'
                                    AND config ?& ARRAY['shadow_mode', 'analysis', 'alerts', 'sheets', 'crm', 'rules']),
    active       boolean     NOT NULL DEFAULT false,
    created_by   text        NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, version)
);
CREATE UNIQUE INDEX tenant_configs_one_active ON tenant_configs (workspace_id) WHERE active;

-- Agentes do workspace. role decide se o agente entra nas análises.
CREATE TABLE agents (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    agent_id     text        NOT NULL,
    name         text        NOT NULL,
    agent_type   text,                                -- SUPPORT / SALE / PERSONAL (API)
    model        text,                                -- prefferModel (API)
    api_status   text,                                -- ACTIVE / INACTIVE (API)
    role         text        NOT NULL DEFAULT 'analyzed'
                             CHECK (role IN ('analyzed', 'analyst', 'lab', 'ignored')),
    synced_at    timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, agent_id)
);

-- Canais do workspace (tipo define regras como a janela de 24h).
CREATE TABLE channels (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    channel_id   text        NOT NULL,
    channel_type text        NOT NULL,
    name         text        NOT NULL,
    agent_id     text,
    connected    boolean,
    synced_at    timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, channel_id)
);

-- Até onde a sincronização pela API já leu, por recurso (chats, interactions...).
CREATE TABLE sync_watermarks (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    resource     text        NOT NULL,
    last_seen_at timestamptz,
    last_run_at  timestamptz,
    PRIMARY KEY (workspace_id, resource)
);

-- Falhas para reprocessamento. Tabela operacional: workspace_id pode ser nulo
-- quando a falha ocorre antes de identificar o cliente (ex.: segredo inválido).
CREATE TABLE processing_failures (
    id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id   text        REFERENCES tenants (workspace_id),
    workflow       text        NOT NULL,
    node           text,
    error_class    text        NOT NULL CHECK (error_class IN ('transient', 'permanent')),
    error_message  text        NOT NULL,              -- sem dados pessoais
    input_ref      text,                              -- referência ao insumo (id do evento, job...)
    created_at     timestamptz NOT NULL DEFAULT now(),
    reprocessed_at timestamptz,
    resolution     text
);
CREATE INDEX processing_failures_workspace_created ON processing_failures (workspace_id, created_at);
CREATE INDEX processing_failures_open ON processing_failures (created_at) WHERE reprocessed_at IS NULL;
