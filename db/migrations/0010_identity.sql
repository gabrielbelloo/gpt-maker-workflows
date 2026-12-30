-- 0010: identidade única do cliente (automação 15, D-072). Reversão: 0010_identity.down.sql
-- Pessoa = person_id compartilhado pelos contatos vinculados. Nada é fundido: contacts não muda.
-- Excluir um contato (pedido de um titular, por exemplo) leva junto os vínculos, as decisões e o histórico dele.

-- Chave de telefone parecido: DDD + 8 últimos dígitos (com ou sem 55 e com ou sem o 9). Só para revisão humana.
CREATE FUNCTION identity_phone_key(phone text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN d ~ '^55[1-9][0-9]{9,10}$' THEN substr(d, 3, 2) || right(d, 8)
                WHEN d ~ '^[1-9][0-9]{9,10}$' THEN left(d, 2) || right(d, 8) END
      FROM (SELECT regexp_replace($1, '\D', '', 'g') AS d) x
$$;

-- Chave de nome parecido: primeira e última palavras, sem acento. Nome de uma palavra só não identifica ninguém: nulo.
CREATE FUNCTION identity_name_key(name text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN n ~ '^[a-z]{2,}( [a-z]+)* [a-z]{2,}$' THEN split_part(n, ' ', 1) || ' ' || split_part(n, ' ', -1) END
      FROM (SELECT btrim(regexp_replace(regexp_replace(lower(normalize($1, NFKD)), '[\u0300-\u036f]', '', 'g'), '[^a-z]+', ' ', 'g')) AS n) x
$$;

CREATE FUNCTION identity_email_key(email text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN e ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN e END FROM (SELECT lower(btrim($1)) AS e) x
$$;

CREATE INDEX contacts_workspace_phone ON contacts (workspace_id, phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX contacts_workspace_phone_key ON contacts (workspace_id, identity_phone_key(phone_e164)) WHERE phone_e164 IS NOT NULL;
CREATE INDEX contacts_workspace_email_key ON contacts (workspace_id, identity_email_key(email)) WHERE email IS NOT NULL;
CREATE INDEX contacts_workspace_name_key ON contacts (workspace_id, identity_name_key(name)) WHERE name IS NOT NULL;

-- Um contato pertence a uma pessoa por vez. O estado anterior fica em identity_link_changes.
CREATE TABLE identity_links (
    workspace_id  text        NOT NULL,
    contact_id    text        NOT NULL,
    person_id     uuid        NOT NULL,
    method        text        NOT NULL CHECK (method IN ('single', 'exact_phone', 'exact_email', 'manual')),
    linked_by     text        NOT NULL,                   -- 'auto' ou o responsável informado na planilha
    linked_at     timestamptz NOT NULL DEFAULT now(),
    evaluated_key text,                                   -- resumo de telefone, e-mail e nome na última avaliação
    PRIMARY KEY (workspace_id, contact_id),
    FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts (workspace_id, contact_id) ON DELETE CASCADE
);
CREATE INDEX identity_links_person ON identity_links (workspace_id, person_id);

-- Par de contatos: vínculo automático (auto), dúvida (pending) ou decisão de uma pessoa (same, different).
-- 'different' impede que o sistema junte os dois de novo.
CREATE TABLE identity_reviews (
    id                   bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id         text        NOT NULL,
    contact_id           text        NOT NULL,
    candidate_contact_id text        NOT NULL,
    reason               text        NOT NULL CHECK (reason IN ('exact_phone', 'exact_email', 'similar_phone', 'similar_name')),
    status               text        NOT NULL CHECK (status IN ('auto', 'pending', 'same', 'different')),
    decided_by           text,
    decided_at           timestamptz,
    note                 text,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    CHECK (contact_id <> candidate_contact_id),
    CHECK ((status IN ('same', 'different')) = (decided_by IS NOT NULL)),
    FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts (workspace_id, contact_id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, candidate_contact_id) REFERENCES contacts (workspace_id, contact_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX identity_reviews_pair ON identity_reviews (workspace_id, LEAST(contact_id, candidate_contact_id), GREATEST(contact_id, candidate_contact_id));
CREATE INDEX identity_reviews_contact ON identity_reviews (workspace_id, contact_id);
CREATE INDEX identity_reviews_candidate ON identity_reviews (workspace_id, candidate_contact_id);

CREATE TABLE identity_link_changes (
    id            bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id  text        NOT NULL,
    contact_id    text        NOT NULL,
    person_before uuid,                                   -- nulo: primeira pessoa do contato
    person_after  uuid        NOT NULL,
    method        text        NOT NULL,
    changed_by    text        NOT NULL,
    review_id     bigint,
    changed_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts (workspace_id, contact_id) ON DELETE CASCADE
);
CREATE INDEX identity_link_changes_contact ON identity_link_changes (workspace_id, contact_id, id);
