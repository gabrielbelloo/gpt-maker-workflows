-- 0011: radar de intenção de compra (automação 1, D-073). Reversão: 0011_opportunities.down.sql
-- Oportunidade = um interesse de compra dentro de uma conversa, do primeiro sinal até alguém marcar ganha ou perdida.
-- A pessoa não é guardada aqui: vem de identity_links na hora da consulta (D-072).

-- Quem usa o resultado de uma análise marca o job na mesma transação em que grava o efeito: nada se perde nem se repete.
ALTER TABLE analysis_jobs ADD COLUMN consumed_at timestamptz;
CREATE INDEX analysis_jobs_unconsumed ON analysis_jobs (workspace_id, job_type, finished_at) WHERE status = 'done' AND consumed_at IS NULL;

CREATE TABLE opportunities (
    id                       bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id             text        NOT NULL,
    chat_id                  text        NOT NULL,
    status                   text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost')),
    score                    integer     NOT NULL CHECK (score BETWEEN 0 AND 100),
    stage                    text        CHECK (stage IN ('curioso', 'avaliando', 'negociando', 'pronto')), -- nula: sem interesse na última análise
    confidence               numeric(4,3) CHECK (confidence BETWEEN 0 AND 1),
    analyst_run_id           bigint      NOT NULL,         -- última análise; os sinais atuais são os dela
    analyzed_at              timestamptz NOT NULL DEFAULT now(),
    last_customer_message_at timestamptz NOT NULL,         -- última mensagem do cliente coberta pela análise
    hot_at                   timestamptz,                  -- primeira vez na nota de corte: a partir daí aparece na planilha
    alerted_stages           text[]      NOT NULL DEFAULT '{}', -- um alerta por etapa
    closed_by                text,                         -- só pessoa fecha (Grill R4-Q4)
    closed_at                timestamptz,
    opened_at                timestamptz NOT NULL DEFAULT now(),
    updated_at               timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, id),
    CHECK ((status = 'open') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
    -- O identificador do chat contém o telefone: quando a retenção o troca (D-064), a troca chega aqui sozinha.
    FOREIGN KEY (workspace_id, chat_id) REFERENCES chats (workspace_id, chat_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX opportunities_one_open ON opportunities (workspace_id, chat_id) WHERE status = 'open';
CREATE INDEX opportunities_chat ON opportunities (workspace_id, chat_id, closed_at);
CREATE INDEX opportunities_hot ON opportunities (workspace_id, last_customer_message_at DESC) WHERE hot_at IS NOT NULL;

CREATE TABLE opportunity_signals (
    id                  bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id        text        NOT NULL,
    opportunity_id      bigint      NOT NULL,
    analyst_run_id      bigint      NOT NULL,
    kind                text        NOT NULL CHECK (kind IN ('product', 'urgency', 'budget', 'objection', 'deadline', 'closing')),
    value               text,                              -- nulo só depois da retenção
    in_catalog          boolean,                           -- só em 'product': está na lista de produtos do cliente
    confidence          numeric(4,3) CHECK (confidence BETWEEN 0 AND 1),
    evidence_message_id text        NOT NULL,
    evidence_quote      text,                              -- mascarado; nulo só depois da retenção
    created_at          timestamptz NOT NULL DEFAULT now(),
    purged_at           timestamptz,
    PRIMARY KEY (workspace_id, id),
    CHECK (purged_at IS NOT NULL OR (value IS NOT NULL AND evidence_quote IS NOT NULL)),
    CHECK ((kind = 'product') = (in_catalog IS NOT NULL)),
    FOREIGN KEY (workspace_id, opportunity_id) REFERENCES opportunities (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX opportunity_signals_opportunity ON opportunity_signals (workspace_id, opportunity_id, analyst_run_id);
CREATE INDEX opportunity_signals_retention ON opportunity_signals (created_at) WHERE purged_at IS NULL;

-- Uma linha por mudança de nota, etapa ou situação (a anterior é a linha de antes).
CREATE TABLE opportunity_changes (
    id             bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id   text        NOT NULL,
    opportunity_id bigint      NOT NULL,
    status         text        NOT NULL,
    score          integer     NOT NULL,
    stage          text,
    changed_by     text        NOT NULL,                   -- 'ai' ou o responsável informado na planilha
    analyst_run_id bigint,
    changed_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, opportunity_id) REFERENCES opportunities (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX opportunity_changes_opportunity ON opportunity_changes (workspace_id, opportunity_id, id);
