-- 0019: fábrica de conhecimento (automação 9, D-083). Reversão: 0019_knowledge.down.sql

-- O assunto de uma análise também pode ser um grupo de perguntas sem resposta.
ALTER TABLE analysis_jobs
    DROP CONSTRAINT analysis_jobs_subject_type_check,
    ADD CONSTRAINT analysis_jobs_subject_type_check CHECK (subject_type IN ('chat', 'interaction', 'agent', 'question_group'));

-- Perguntas iguais com palavras diferentes ficam no mesmo grupo. Um grupo é de um agente só: cada um tem os seus treinamentos.
CREATE TABLE question_groups (
    id           bigserial   PRIMARY KEY,
    workspace_id text        NOT NULL,
    agent_id     text        NOT NULL,
    label        text        NOT NULL CHECK (length(label) BETWEEN 1 AND 200),   -- a pergunta resumida, mascarada
    -- resolved: o treinamento foi criado ou uma pessoa resolveu; volta a 'open' se a pergunta se repetir. dismissed: não volta sozinho.
    status       text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    decided_by   text,
    decided_at   timestamptz,
    reopened_at  timestamptz,                                -- pede uma análise nova
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    FOREIGN KEY (workspace_id, agent_id) REFERENCES agents (workspace_id, agent_id),
    CONSTRAINT question_groups_decided CHECK (status = 'open' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX question_groups_agent ON question_groups (workspace_id, agent_id, status);

-- Uma linha por aviso onLackKnowLedge. A conversa não é copiada para cá: quem precisa contar conversas lê o evento bruto.
CREATE TABLE unanswered_questions (
    id            bigserial   PRIMARY KEY,
    workspace_id  text        NOT NULL,
    agent_id      text        NOT NULL,
    event_id      bigint      NOT NULL,                      -- inbound_events.id
    question      text,                                      -- mascarada; some depois de 12 meses
    question_norm text,                                      -- sem acento, caixa e pontuação: pergunta idêntica não vai à IA
    asked_at      timestamptz NOT NULL,
    group_id      bigint,
    purged_at     timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, event_id),
    FOREIGN KEY (workspace_id, agent_id) REFERENCES agents (workspace_id, agent_id),
    FOREIGN KEY (workspace_id, group_id) REFERENCES question_groups (workspace_id, id)
);
CREATE INDEX unanswered_questions_agent ON unanswered_questions (workspace_id, agent_id, question_norm);
CREATE INDEX unanswered_questions_group ON unanswered_questions (workspace_id, group_id, asked_at);
CREATE INDEX unanswered_questions_retention ON unanswered_questions (asked_at) WHERE purged_at IS NULL;

-- O que cada análise (ou pessoa) propôs para um grupo. Vale a mais nova.
CREATE TABLE knowledge_suggestions (
    id               bigserial   PRIMARY KEY,
    workspace_id     text        NOT NULL,
    group_id         bigint      NOT NULL,
    author           text        NOT NULL CHECK (author IN ('ai', 'person')),
    cause            text        CHECK (cause IN ('missing_training', 'confusing_training', 'behavior', 'not_training')),
    explanation      text,
    draft_text       text        CHECK (length(draft_text) <= 1000),
    sources          jsonb       NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(sources) = 'array'),  -- [{ref, title, quote}]
    creates_training boolean     NOT NULL DEFAULT false,     -- vira pedido de aprovação
    action_id        bigint      REFERENCES external_actions (id),
    analyst_run_id   bigint      UNIQUE,
    created_by       text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, group_id) REFERENCES question_groups (workspace_id, id),
    CONSTRAINT knowledge_suggestions_author CHECK ((author = 'ai') = (analyst_run_id IS NOT NULL) AND (author = 'person') = (created_by IS NOT NULL)),
    CONSTRAINT knowledge_suggestions_training CHECK (NOT creates_training OR draft_text IS NOT NULL),
    CONSTRAINT knowledge_suggestions_action CHECK (action_id IS NULL OR creates_training)
);
CREATE INDEX knowledge_suggestions_group ON knowledge_suggestions (workspace_id, group_id, id);
CREATE UNIQUE INDEX knowledge_suggestions_action ON knowledge_suggestions (workspace_id, action_id) WHERE action_id IS NOT NULL;

-- Quando cada fonte foi lida por inteiro. origin: 'agent:<id>' (os textos do próprio agente) ou o endereço configurado da fonte pública.
CREATE TABLE knowledge_sources (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    origin       text        NOT NULL,
    checked_at   timestamptz NOT NULL,                       -- início da leitura
    texts        integer     NOT NULL DEFAULT 0,
    removed      boolean     NOT NULL DEFAULT false,         -- o agente não existe mais no GPT Maker
    PRIMARY KEY (workspace_id, origin)
);

-- Palavras de um texto para a busca, com e sem acento (o cliente escreve dos dois jeitos).
CREATE FUNCTION knowledge_words(p_text text) RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT to_tsvector('pg_catalog.portuguese'::regconfig, lower(p_text))
        || to_tsvector('pg_catalog.portuguese'::regconfig,  -- plurais que o dicionário não junta: mensagens, webhooks
               regexp_replace(regexp_replace(translate(lower(p_text), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), 'ns\M', 'm', 'g'), '([a-z]{4,})s\M', '\1', 'g'))
$$;

-- Trechos das fontes: o que a IA recebe para dizer a causa e escrever o rascunho. Só configuração do agente e páginas públicas.
CREATE TABLE knowledge_texts (
    workspace_id text     NOT NULL,
    origin       text     NOT NULL,
    ref          text     NOT NULL,                          -- 'training:<id>', 'behavior', endereço da página; '#n' nas continuações
    kind         text     NOT NULL,
    title        text     NOT NULL,
    body         text     NOT NULL,
    search       tsvector GENERATED ALWAYS AS (setweight(knowledge_words(title), 'A') || knowledge_words(body)) STORED,
    PRIMARY KEY (workspace_id, origin, ref),
    FOREIGN KEY (workspace_id, origin) REFERENCES knowledge_sources (workspace_id, origin) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);

-- As perguntas de uma rodada de agrupamento: as 30 mais antigas sem grupo, sem repetir as idênticas. A mesma consulta serve para
-- montar o pedido à IA e para aplicar a resposta: o que ela não agrupar também precisa de um destino.
CREATE FUNCTION knowledge_batch(p_workspace text, p_agent text, p_until timestamptz)
RETURNS TABLE (question_id bigint, question text, question_norm text) LANGUAGE sql STABLE AS $$
    SELECT min(q.id), (array_agg(q.question ORDER BY q.id))[1], q.question_norm
      FROM unanswered_questions q
     WHERE q.workspace_id = p_workspace AND q.agent_id = p_agent AND q.group_id IS NULL AND q.purged_at IS NULL
       AND q.question_norm <> '' AND q.created_at <= p_until
     GROUP BY q.question_norm
     ORDER BY min(q.id)
     LIMIT 30
$$;

-- Os grupos que o agente já tem, para a IA reaproveitar em vez de criar outro: até 40, os que têm mais palavras em comum com a rodada.
CREATE FUNCTION knowledge_groups(p_workspace text, p_agent text, p_until timestamptz) RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH b AS MATERIALIZED (
        SELECT tsvector_to_array(knowledge_words(COALESCE(string_agg(question, ' '), ''))) AS words FROM knowledge_batch(p_workspace, p_agent, p_until)
    ), g AS (
        SELECT o.id, left(o.label, 150) AS label FROM question_groups o, b
         WHERE o.workspace_id = p_workspace AND o.agent_id = p_agent
           AND EXISTS (SELECT 1 FROM unanswered_questions q WHERE q.workspace_id = o.workspace_id AND q.group_id = o.id AND q.purged_at IS NULL)
         ORDER BY (SELECT count(*) FROM unnest(tsvector_to_array(knowledge_words(o.label))) AS w(x) WHERE w.x = ANY (b.words)) DESC, o.id DESC
         LIMIT 40
    )
    SELECT jsonb_build_object('groups', COALESCE(jsonb_agg(jsonb_build_object('group_id', id, 'label', label) ORDER BY id), '[]'::jsonb)) FROM g
$$;

-- O que a IA lê para analisar um grupo, do menos ao mais importante: trechos das fontes públicas configuradas, textos do agente, perfil e
-- comportamento (sempre) e, por último, as perguntas. Busca por palavras: cada uma pesa mais quanto menos textos a têm ("GPT Maker" está em
-- quase todos e vale pouco). Nada sai do banco para fazer a busca.
CREATE FUNCTION knowledge_context(p_workspace text, p_group bigint)
RETURNS TABLE (n bigint, id text, role text, kind text, body text) LANGUAGE sql STABLE AS $$
WITH g AS (
    SELECT * FROM question_groups WHERE workspace_id = p_workspace AND id = p_group
), asked AS MATERIALIZED (
    SELECT min(q.id) AS id, (array_agg(q.question ORDER BY q.id DESC))[1] AS question, max(q.id) AS last
      FROM unanswered_questions q JOIN g ON q.group_id = g.id
     WHERE q.workspace_id = p_workspace AND q.purged_at IS NULL
     GROUP BY q.question_norm ORDER BY max(q.id) DESC LIMIT 10
), words AS MATERIALIZED (       -- w: uma forma da palavra; k: todas as formas dela, para contar cada palavra uma vez só
    SELECT DISTINCT x.w, f.forms::text AS k
      FROM regexp_split_to_table(concat_ws(' ', (SELECT label FROM g), (SELECT string_agg(question, ' ') FROM asked)), '[^[:alnum:]]+') token,
           LATERAL (SELECT tsvector_to_array(knowledge_words(token)) AS forms) f, unnest(f.forms) x(w)
     WHERE x.w <> ALL (tsvector_to_array(knowledge_words(  -- palavras de pergunta não são assunto
           'quanto quantos quanta quantas qual quais onde quando posso pode podem poder consigo consegue conseguem dá dar fazer faz faço quero queria gostaria preciso precisa saber existe tem têm ter você vocês vc vcs agente')))
), texts AS MATERIALIZED (
    SELECT DISTINCT ON (t.ref) t.*, t.origin = 'agent:' || g.agent_id AS own
      FROM knowledge_texts t, g
     WHERE t.workspace_id = p_workspace
       AND (t.origin = 'agent:' || g.agent_id
         OR t.origin IN (SELECT s->>'url' FROM tenant_configs c, jsonb_path_query(c.config, '$.rules.knowledge_draft.sources[*]') s
                          WHERE c.workspace_id = p_workspace AND c.active))
     ORDER BY t.ref, t.origin
), hits AS MATERIALIZED (  -- quantas vezes a palavra aparece; no título vale por três
    SELECT t.ref, t.own, x.lexeme AS w, (SELECT sum(CASE k WHEN 'A' THEN 3 ELSE 1 END) FROM unnest(x.weights) k)::float8 AS f
      FROM texts t, unnest(t.search) x WHERE x.lexeme IN (SELECT w FROM words)
), weight AS (                 -- palavra rara pesa mais (BM25)
    SELECT own, w, ln(1 + ((SELECT count(*) FROM texts t WHERE t.own = h.own) - count(*) + 0.5) / (count(*) + 0.5)) AS idf FROM hits h GROUP BY own, w
), scored AS (
    SELECT ref, own, sum(best) AS score
      FROM (SELECT h.ref, h.own, max(weight.idf * h.f / (h.f + 1.2)) AS best FROM hits h JOIN weight USING (own, w) JOIN words USING (w) GROUP BY h.ref, h.own, words.k) s GROUP BY ref, own
), ranked AS (                 -- até 3 trechos da mesma página, para caberem outras
    SELECT ref, own, row_number() OVER (PARTITION BY own ORDER BY score DESC, ref) AS r
      FROM (SELECT *, row_number() OVER (PARTITION BY own, regexp_replace(ref, '#\d+$', '') ORDER BY score DESC, ref) AS page FROM scored) s WHERE page <= 3
), chosen AS (
    SELECT t.*, CASE WHEN NOT t.own THEN 1 WHEN t.kind IN ('PERFIL', 'FONTES_NAO_LIDAS', 'COMPORTAMENTO') THEN 3 ELSE 2 END AS step, COALESCE(k.r, 0) AS r
      FROM texts t LEFT JOIN ranked k USING (ref, own)
     WHERE k.r <= 8 OR (t.own AND t.kind IN ('PERFIL', 'FONTES_NAO_LIDAS', 'COMPORTAMENTO'))
), list AS (
    SELECT step, -r AS pos, ref AS id, 'system' AS role, kind, title || E'\n' || body AS body FROM chosen WHERE step < 3
    UNION ALL
    SELECT step, row_number() OVER (ORDER BY kind DESC, COALESCE(substring(ref FROM '#(\d+)$')::int, 1)), ref, 'system', kind, title || E'\n' || body FROM chosen WHERE step = 3
    UNION ALL
    SELECT 4, last, 'question:' || id, 'user', 'PERGUNTA', question FROM asked
)
SELECT row_number() OVER (ORDER BY step, pos), id, role, kind, body FROM list ORDER BY step, pos
$$;
