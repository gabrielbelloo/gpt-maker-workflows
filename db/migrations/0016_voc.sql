-- 0016: voz do cliente (automação 7, D-079). Reversão: 0016_voc.down.sql

-- Categorias por cliente. A IA só sugere; aprovar, renomear, juntar e recusar é de uma pessoa, na planilha.
CREATE TABLE voc_categories (
    workspace_id text        NOT NULL,
    category_id  bigint      GENERATED ALWAYS AS IDENTITY,
    name         text        NOT NULL CHECK (length(name) BETWEEN 3 AND 60),
    name_key     text        NOT NULL,                       -- nome sem acento, caixa nem pontuação: o mesmo nome não entra duas vezes
    status       text        NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'approved', 'rejected', 'merged')),
    merged_into  bigint,                                     -- juntada a outra: as menções contam lá, e desfazer é só mudar isto
    decided_by   text,
    decided_at   timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, category_id),
    UNIQUE (workspace_id, name_key),
    CHECK ((status = 'merged') = (merged_into IS NOT NULL)),
    CHECK (merged_into <> category_id),
    CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
    CHECK ((status = 'suggested') = (decided_by IS NULL)),
    FOREIGN KEY (workspace_id, merged_into) REFERENCES voc_categories (workspace_id, category_id)
);
CREATE INDEX voc_categories_merged ON voc_categories (workspace_id, merged_into) WHERE merged_into IS NOT NULL;

-- Uma menção: o que um cliente disse sobre um assunto, ligada à conversa e à mensagem.
CREATE TABLE voc_items (
    workspace_id   text         NOT NULL,
    id             bigint       GENERATED ALWAYS AS IDENTITY,
    chat_id        text         NOT NULL,
    message_id     text         NOT NULL,
    category_id    bigint       NOT NULL,                    -- a que a IA deu; a que vale está em voc_mentions
    kind           text         NOT NULL CHECK (kind IN ('complaint', 'difficulty', 'need', 'praise')),
    summary        text,                                     -- mascarado; nulo só depois da retenção
    evidence_quote text,                                     -- idem
    confidence     numeric(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    said_at        timestamptz  NOT NULL,                    -- hora da mensagem: a menção conta na semana em que foi dita
    analyst_run_id bigint       NOT NULL,
    created_at     timestamptz  NOT NULL DEFAULT now(),
    purged_at      timestamptz,
    PRIMARY KEY (workspace_id, id),
    UNIQUE (workspace_id, message_id, category_id, kind),
    CHECK (purged_at IS NOT NULL OR (summary IS NOT NULL AND evidence_quote IS NOT NULL)),
    FOREIGN KEY (workspace_id, category_id) REFERENCES voc_categories (workspace_id, category_id),
    -- O identificador do chat contém o telefone: quando a retenção o troca (D-064), a troca chega aqui sozinha.
    FOREIGN KEY (workspace_id, chat_id) REFERENCES chats (workspace_id, chat_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX voc_items_said ON voc_items (workspace_id, said_at);
CREATE INDEX voc_items_chat ON voc_items (workspace_id, chat_id);
CREATE INDEX voc_items_category ON voc_items (workspace_id, category_id);
CREATE INDEX voc_items_retention ON voc_items (said_at) WHERE purged_at IS NULL;

-- Menções com a categoria que vale hoje (a de destino, se foram juntadas) e a pessoa que falou.
CREATE VIEW voc_mentions AS
SELECT i.workspace_id, i.id, i.chat_id, i.message_id, i.kind, i.summary, i.evidence_quote, i.confidence, i.said_at, i.purged_at,
       e.category_id, e.name AS category_name, e.status AS category_status, p.person_key
  FROM voc_items i
  JOIN voc_categories c ON c.workspace_id = i.workspace_id AND c.category_id = i.category_id
  JOIN voc_categories e ON e.workspace_id = c.workspace_id AND e.category_id = COALESCE(c.merged_into, c.category_id)
  JOIN chat_people p ON p.workspace_id = i.workspace_id AND p.chat_id = i.chat_id;
