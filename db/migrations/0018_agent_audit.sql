-- 0018: auditor de agentes (automação 24, D-082). Reversão: 0018_agent_audit.down.sql

-- O assunto de uma análise também pode ser um agente: o que a IA lê são os textos dele, guardados em agent_snapshots.
ALTER TABLE analysis_jobs
    DROP CONSTRAINT analysis_jobs_subject_type_check,
    ADD CONSTRAINT analysis_jobs_subject_type_check CHECK (subject_type IN ('chat', 'interaction', 'agent'));

-- O que a última verificação leu de cada agente (uma linha por agente, sempre a mais nova). Só textos: endereços completos,
-- cabeçalhos e parâmetros das intenções podem ter chaves de acesso e nunca entram aqui.
CREATE TABLE agent_snapshots (
    workspace_id  text        NOT NULL,
    agent_id      text        NOT NULL,
    items         jsonb       NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array'),  -- [{id, type, label, text}], do menos ao mais importante
    content_hash  text        NOT NULL,                        -- md5 de items: a IA só analisa de novo quando muda
    coverage      jsonb       NOT NULL DEFAULT '{}',           -- {trainings, intentions, unread, left_out}
    removed       boolean     NOT NULL DEFAULT false,          -- o agente não existe mais no GPT Maker
    changed_at    timestamptz NOT NULL DEFAULT now(),
    checked_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, agent_id),
    FOREIGN KEY (workspace_id, agent_id) REFERENCES agents (workspace_id, agent_id)
);

-- Recomendações do auditor. São só sugestões: nenhuma automação altera o agente.
CREATE TABLE audit_recommendations (
    id             bigserial   PRIMARY KEY,
    workspace_id   text        NOT NULL,
    agent_id       text        NOT NULL,
    source         text        NOT NULL CHECK (source IN ('rule', 'ai')),
    fingerprint    text        NOT NULL,                       -- o mesmo achado em outra verificação cai na mesma linha
    kind           text        NOT NULL CHECK (kind IN ('contradiction', 'conflict', 'gap', 'config', 'repetition', 'improvement')),
    priority       text        NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    finding        text        NOT NULL,
    recommendation text        NOT NULL,
    evidence       jsonb       NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence) = 'array'),  -- [{item, label, quote}], mascarado
    -- applied: uma pessoa disse que resolveu; dismissed: não quer ver de novo; gone: a última verificação não encontrou mais.
    status         text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed', 'gone')),
    decided_by     text,
    decided_at     timestamptz,
    reopened_at    timestamptz,                                -- voltou a aparecer depois de aplicada ou sumida
    closed_at      timestamptz,
    analyst_run_id bigint,
    first_seen_at  timestamptz NOT NULL DEFAULT now(),
    last_seen_at   timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, agent_id) REFERENCES agents (workspace_id, agent_id),
    UNIQUE (workspace_id, agent_id, fingerprint),
    CONSTRAINT audit_recommendations_decided CHECK (status NOT IN ('applied', 'dismissed') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
    CONSTRAINT audit_recommendations_closed CHECK ((status = 'gone') = (closed_at IS NOT NULL)),
    CONSTRAINT audit_recommendations_run CHECK ((source = 'ai') = (analyst_run_id IS NOT NULL))
);
