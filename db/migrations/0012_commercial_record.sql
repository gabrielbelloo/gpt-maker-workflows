-- 0012: registro comercial (automação 16, D-074). Reversão: 0012_commercial_record.down.sql
-- Um valor por campo e por oportunidade (a do radar, 0011). O que uma pessoa editou nunca é trocado pela IA (Grill R4-Q3).

CREATE TABLE commercial_fields (
    workspace_id        text        NOT NULL,
    opportunity_id      bigint      NOT NULL,
    field               text        NOT NULL CHECK (field IN ('product', 'need', 'budget', 'deadline', 'objections', 'commitments')),
    value               text,                              -- nulo: apagado por uma pessoa ou pela retenção
    source              text        NOT NULL CHECK (source IN ('ai', 'human')),
    confidence          numeric(4,3) CHECK (confidence BETWEEN 0 AND 1),
    evidence_message_id text,                              -- nulo quando a pessoa digitou o valor
    evidence_quote      text,                              -- mascarado
    said_at             timestamptz,                       -- quando o cliente disse
    updated_by          text        NOT NULL,              -- 'ai' ou o responsável informado na planilha
    updated_at          timestamptz NOT NULL DEFAULT now(),
    purged_at           timestamptz,
    PRIMARY KEY (workspace_id, opportunity_id, field),
    -- Valor da IA sempre tem confiança e evidência.
    CHECK (source = 'human' OR purged_at IS NOT NULL
           OR (value IS NOT NULL AND confidence IS NOT NULL AND evidence_message_id IS NOT NULL AND evidence_quote IS NOT NULL)),
    FOREIGN KEY (workspace_id, opportunity_id) REFERENCES opportunities (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX commercial_fields_retention ON commercial_fields (updated_at) WHERE purged_at IS NULL;

-- Uma linha por alteração: antes, depois, origem, mensagem e data.
CREATE TABLE commercial_field_changes (
    id                  bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id        text        NOT NULL,
    opportunity_id      bigint      NOT NULL,
    field               text        NOT NULL,
    value_before        text,
    value_after         text,
    source              text        NOT NULL CHECK (source IN ('ai', 'human')),
    changed_by          text        NOT NULL,
    confidence          numeric(4,3),
    evidence_message_id text,
    analyst_run_id      bigint,
    changed_at          timestamptz NOT NULL DEFAULT now(),
    purged_at           timestamptz,
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, opportunity_id) REFERENCES opportunities (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX commercial_field_changes_opportunity ON commercial_field_changes (workspace_id, opportunity_id, field, id);
CREATE INDEX commercial_field_changes_retention ON commercial_field_changes (changed_at) WHERE purged_at IS NULL;

-- Valor que a IA não pôde gravar: confiança abaixo do mínimo ou campo já editado por uma pessoa. Só uma pessoa aceita ou recusa.
CREATE TABLE commercial_suggestions (
    id                  bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id        text        NOT NULL,
    opportunity_id      bigint      NOT NULL,
    field               text        NOT NULL CHECK (field IN ('product', 'need', 'budget', 'deadline', 'objections', 'commitments')),
    value               text,                              -- nulo só depois da retenção
    confidence          numeric(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    evidence_message_id text        NOT NULL,
    evidence_quote      text,
    said_at             timestamptz,
    analyst_run_id      bigint      NOT NULL,
    status              text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
    decided_by          text,
    decided_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    purged_at           timestamptz,
    PRIMARY KEY (workspace_id, id),
    CHECK ((status = 'pending') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
    CHECK (purged_at IS NOT NULL OR (value IS NOT NULL AND evidence_quote IS NOT NULL)),
    FOREIGN KEY (workspace_id, opportunity_id) REFERENCES opportunities (workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX commercial_suggestions_one_pending ON commercial_suggestions (workspace_id, opportunity_id, field) WHERE status = 'pending';
CREATE INDEX commercial_suggestions_opportunity ON commercial_suggestions (workspace_id, opportunity_id, field, status);
CREATE INDEX commercial_suggestions_retention ON commercial_suggestions (created_at) WHERE purged_at IS NULL;
