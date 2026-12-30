-- 0014: casos não resolvidos (automação 4, D-076). Reversão: 0014_cases.down.sql

-- Um caso por atendimento encerrado sem solução. As automações 18 e 21 ampliam case_type quando forem construídas.
CREATE TABLE cases (
    id                 bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id       text        NOT NULL,
    case_type          text        NOT NULL CHECK (case_type IN ('unresolved')),
    subject_type       text        NOT NULL CHECK (subject_type IN ('interaction')),
    subject_id         text        NOT NULL,                 -- atendimento
    chat_id            text        NOT NULL,                 -- quem é o cliente (planilha e alerta)
    status             text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'false_positive')),
    severity           text        NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
    signals            text[]      NOT NULL CHECK (cardinality(signals) > 0 AND signals <@
                                   ARRAY['unanswered', 'dissatisfaction', 'closed_pending', 'no_human_reply', 'returned', 'no_solution']),
    topic              text,                                 -- assunto (mascarado); nulo só depois da retenção
    justification      text,                                 -- idem
    evidence           jsonb       NOT NULL DEFAULT '[]',    -- [{message_id, quote}]; vazia depois da retenção
    repeats_subject_id text,                                 -- atendimento anterior com o mesmo assunto (sinal 'returned')
    analyst_run_id     bigint      NOT NULL,
    alerted_at         timestamptz,                          -- um alerta por caso
    decided_by         text,                                 -- só pessoa muda a situação
    decided_at         timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    purged_at          timestamptz,
    PRIMARY KEY (workspace_id, id),
    UNIQUE (workspace_id, case_type, subject_id),
    CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
    CHECK (status = 'open' OR decided_by IS NOT NULL),
    CHECK (('returned' = ANY (signals)) = (repeats_subject_id IS NOT NULL)),
    CHECK (purged_at IS NOT NULL OR (topic IS NOT NULL AND justification IS NOT NULL)),
    -- O identificador do chat contém o telefone: quando a retenção o troca (D-064), a troca chega aqui sozinha.
    FOREIGN KEY (workspace_id, chat_id) REFERENCES chats (workspace_id, chat_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX cases_chat ON cases (workspace_id, chat_id);
CREATE INDEX cases_queue ON cases (workspace_id, case_type, created_at DESC);
CREATE INDEX cases_retention ON cases (created_at) WHERE purged_at IS NULL;

CREATE TABLE case_changes (
    id           bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id text        NOT NULL,
    case_id      bigint      NOT NULL,
    status       text        NOT NULL,
    changed_by   text        NOT NULL,                       -- 'ai' ou o responsável informado na planilha
    changed_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, case_id) REFERENCES cases (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX case_changes_case ON case_changes (workspace_id, case_id, id);
