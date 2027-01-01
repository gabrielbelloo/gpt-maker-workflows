-- Expurgo de dados pessoais além do prazo (D-010, D-059), em lotes de até $3 linhas por tabela por rodada
-- (o workflow repete enquanto alguma tabela encher o lote, até 10 rodadas por execução).
-- $1: meses (12; nunca menos de 12); $2: só este workspace, ou vazio (testes).
-- As expressões de data são as dos índices *_retention (0006, 0007).
-- Contatos sem atividade no prazo são anonimizados (D-061): nome, telefone e e-mail; eventos de atendimento perdem o contextId.
-- Apaga conteúdo e mantém a linha (indicadores seguem valendo); só processing_failures é apagada de vez.
-- Nunca toca evento bruto ainda na fila nem ação ainda em andamento.
WITH p AS (SELECT now() - make_interval(months => GREATEST($1::int, 12)) AS cutoff, NULLIF($2::text, '') AS ws, $3::int AS lim),
m AS (
    UPDATE messages t SET text = NULL, media = NULL, referral = NULL, purged_at = now()
     WHERE (t.workspace_id, t.message_id) IN (
           SELECT m.workspace_id, m.message_id FROM messages m, p
            WHERE m.purged_at IS NULL AND COALESCE(m.sent_at, m.received_at) < p.cutoff AND (p.ws IS NULL OR m.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF m SKIP LOCKED)
    RETURNING 1
), i AS (
    UPDATE interactions t SET observation = NULL
     WHERE (t.workspace_id, t.interaction_id) IN (
           SELECT i.workspace_id, i.interaction_id FROM interactions i, p
            WHERE i.observation IS NOT NULL AND COALESCE(i.start_at, i.resolved_at, i.transfer_at, i.synced_at) < p.cutoff AND (p.ws IS NULL OR i.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF i SKIP LOCKED)
    RETURNING 1
), e AS (
    UPDATE inbound_events t SET payload = '{}'::jsonb, headers = NULL, purged_at = now()
     WHERE t.id IN (
           SELECT e.id FROM inbound_events e, p
            WHERE e.purged_at IS NULL AND e.received_at < p.cutoff AND e.status IN ('processed', 'failed', 'rejected')
              AND (p.ws IS NULL OR e.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF e SKIP LOCKED)
    RETURNING 1
), x AS (
    UPDATE interaction_events t SET details = NULLIF(t.details - 'summary' - 'observation', '{}'::jsonb), context_id = NULL
     WHERE t.id IN (
           SELECT x.id FROM interaction_events x, p
            WHERE ((x.details IS NOT NULL AND x.details ?| ARRAY['summary', 'observation']) OR x.context_id IS NOT NULL) AND x.received_at < p.cutoff AND (p.ws IS NULL OR x.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF x SKIP LOCKED)
    RETURNING 1
), r AS (
    UPDATE analyst_runs t SET output = NULL, purged_at = now()
     WHERE t.id IN (
           SELECT r.id FROM analyst_runs r, p
            WHERE r.purged_at IS NULL AND r.created_at < p.cutoff AND (p.ws IS NULL OR r.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF r SKIP LOCKED)
    RETURNING 1
), a AS (
    -- Mantém método, tipo de caminho, quem aprovou e o desfecho (auditoria); apaga o chat (tem o telefone), texto, observação da decisão e
    -- a resposta resumida. O payload_hash deixa de bater, de propósito.
    UPDATE external_actions t SET payload = jsonb_set(jsonb_set(t.payload, '{body}', '{}'::jsonb), '{path}',
                                      to_jsonb(regexp_replace(t.payload->>'path', '^(/v2/chat/)[^/]+', '\1anon'))), summary = NULL, decision_note = NULL,
                                  result = NULL, purged_at = now()
     WHERE t.id IN (
           SELECT a.id FROM external_actions a, p
            WHERE a.purged_at IS NULL AND a.created_at < p.cutoff
              AND a.status NOT IN ('pending_approval', 'approved', 'executing', 'sending') AND (p.ws IS NULL OR a.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF a SKIP LOCKED)
    RETURNING 1
), f AS (
    DELETE FROM processing_failures t
     WHERE t.id IN (
           SELECT f.id FROM processing_failures f, p
            WHERE f.created_at < p.cutoff AND (p.ws IS NULL OR f.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF f SKIP LOCKED)
    RETURNING 1
), co AS (
    UPDATE contacts t SET name = NULL, phone_e164 = NULL, email = NULL
     WHERE (t.workspace_id, t.contact_id) IN (
           SELECT c.workspace_id, c.contact_id FROM contacts c, p
            WHERE (c.name IS NOT NULL OR c.phone_e164 IS NOT NULL OR c.email IS NOT NULL) AND GREATEST(c.last_seen_at, c.first_seen_at, c.updated_at) < p.cutoff
              AND (p.ws IS NULL OR c.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF c SKIP LOCKED)
    RETURNING 1
), sg AS (
    -- Sinais de oportunidade: some o que o cliente disse; tipo, confiança e o histórico da oportunidade ficam.
    UPDATE opportunity_signals t SET value = NULL, evidence_quote = NULL, purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT s.workspace_id, s.id FROM opportunity_signals s, p
            WHERE s.purged_at IS NULL AND s.created_at < p.cutoff AND (p.ws IS NULL OR s.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF s SKIP LOCKED)
    RETURNING 1
), cf AS (
    -- Registro comercial (D-074): some o conteúdo; o campo expurgado volta a aceitar valor novo da IA.
    UPDATE commercial_fields t SET value = NULL, evidence_quote = NULL, purged_at = now()
     WHERE (t.workspace_id, t.opportunity_id, t.field) IN (
           SELECT z.workspace_id, z.opportunity_id, z.field FROM commercial_fields z, p
            WHERE z.purged_at IS NULL AND z.updated_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), cc AS (
    UPDATE commercial_field_changes t SET value_before = NULL, value_after = NULL, purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM commercial_field_changes z, p
            WHERE z.purged_at IS NULL AND z.changed_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), cs AS (
    UPDATE commercial_suggestions t SET value = NULL, evidence_quote = NULL,
           status = CASE WHEN t.status = 'pending' THEN 'superseded' ELSE t.status END, decided_by = COALESCE(t.decided_by, 'retention'), decided_at = COALESCE(t.decided_at, now()), purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM commercial_suggestions z, p
            WHERE z.purged_at IS NULL AND z.created_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), ra AS (
    -- Retomadas (D-075): some o texto; o resultado e as datas ficam.
    UPDATE recovery_attempts t SET message = NULL, reason = NULL, purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM recovery_attempts z, p
            WHERE z.purged_at IS NULL AND z.created_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), oo AS (
    -- O pedido de não contato continua valendo; some só o trecho.
    UPDATE contact_opt_outs t SET evidence_quote = NULL, purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM contact_opt_outs z, p
            WHERE z.purged_at IS NULL AND z.created_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), ks AS (
    -- Casos (D-076): somem o assunto, a justificativa e os trechos; gravidade, sinais, situação e datas ficam.
    UPDATE cases t SET topic = NULL, justification = NULL, evidence = '[]', purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM cases z, p
            WHERE z.purged_at IS NULL AND z.created_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), nm AS (
    -- Atendentes (D-078): some o nome de quem não atende há 12 meses; as mensagens guardam só o identificador.
    DELETE FROM attendants t
     WHERE (t.workspace_id, t.human_user_id) IN (
           SELECT z.workspace_id, z.human_user_id FROM attendants z, p
            WHERE z.last_seen_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), vc AS (
    -- Voz do cliente (D-079): somem o resumo e o trecho, pela data da fala; assunto, tipo e data ficam.
    UPDATE voc_items t SET summary = NULL, evidence_quote = NULL, purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM voc_items z, p
            WHERE z.purged_at IS NULL AND z.said_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING 1
), uq AS (
    -- Perguntas sem resposta (D-083): some o texto; agente, grupo e data ficam.
    UPDATE unanswered_questions t SET question = NULL, question_norm = NULL, purged_at = now()
     WHERE (t.workspace_id, t.id) IN (
           SELECT z.workspace_id, z.id FROM unanswered_questions z, p
            WHERE z.purged_at IS NULL AND z.asked_at < p.cutoff AND (p.ws IS NULL OR z.workspace_id = p.ws)
            LIMIT (SELECT lim FROM p) FOR UPDATE OF z SKIP LOCKED)
    RETURNING t.workspace_id, t.id, t.group_id
), ug AS (
    -- O resumo do grupo pode ser a própria pergunta: some junto com a última delas.
    UPDATE question_groups t SET label = '(pergunta apagada)', updated_at = now()
     WHERE (t.workspace_id, t.id) IN (SELECT uq.workspace_id, uq.group_id FROM uq)
       AND NOT EXISTS (SELECT 1 FROM unanswered_questions z WHERE z.workspace_id = t.workspace_id AND z.group_id = t.id AND z.purged_at IS NULL AND z.id NOT IN (SELECT uq.id FROM uq))
    RETURNING 1
)
SELECT (SELECT count(*) FROM m) AS messages, (SELECT count(*) FROM i) AS interactions, (SELECT count(*) FROM e) AS inbound_events,
       (SELECT count(*) FROM x) AS interaction_events, (SELECT count(*) FROM r) AS analyst_runs,
       (SELECT count(*) FROM a) AS external_actions, (SELECT count(*) FROM f) AS processing_failures,
       GREATEST((SELECT count(*) FROM m), (SELECT count(*) FROM i), (SELECT count(*) FROM e), (SELECT count(*) FROM x),
                (SELECT count(*) FROM r), (SELECT count(*) FROM a), (SELECT count(*) FROM f), (SELECT count(*) FROM co), (SELECT count(*) FROM sg),
                (SELECT count(*) FROM cf), (SELECT count(*) FROM cc), (SELECT count(*) FROM cs), (SELECT count(*) FROM ra), (SELECT count(*) FROM oo), (SELECT count(*) FROM ks), (SELECT count(*) FROM nm), (SELECT count(*) FROM vc), (SELECT count(*) FROM uq)) >= (SELECT lim FROM p) AS more,
       -- Itens ainda abertos além do prazo (não são expurgados; o workflow avisa uma vez por dia).
       (SELECT count(*) FROM inbound_events o, p WHERE o.purged_at IS NULL AND o.received_at < p.cutoff
           AND o.status NOT IN ('processed', 'failed', 'rejected') AND (p.ws IS NULL OR o.workspace_id = p.ws)) AS inbound_events_open,
       (SELECT count(*) FROM external_actions o, p WHERE o.purged_at IS NULL AND o.created_at < p.cutoff
           AND o.status IN ('pending_approval', 'approved', 'executing', 'sending') AND (p.ws IS NULL OR o.workspace_id = p.ws)) AS external_actions_open,
       (SELECT count(*) FROM co) AS contacts, (SELECT count(*) FROM sg) AS opportunity_signals,
       (SELECT count(*) FROM cf) AS commercial_fields, (SELECT count(*) FROM cc) AS commercial_field_changes, (SELECT count(*) FROM cs) AS commercial_suggestions,
       (SELECT count(*) FROM ra) AS recovery_attempts, (SELECT count(*) FROM oo) AS contact_opt_outs,
       (SELECT count(*) FROM ks) AS cases, (SELECT count(*) FROM nm) AS attendants, (SELECT count(*) FROM vc) AS voc_items,
       (SELECT count(*) FROM uq) AS unanswered_questions;
