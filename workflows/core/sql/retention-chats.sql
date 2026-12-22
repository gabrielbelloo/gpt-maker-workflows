-- Troca o identificador de chats sem atividade há mais de $1 meses (D-064): "<canal>-<telefone>" → "<canal>-anon-<aleatório>".
-- $1: meses (12; nunca menos de 12); $2: só este workspace, ou vazio (testes); $3: lote (no máximo 500 chats por rodada).
-- Código aleatório (não um hash): não dá para voltar ao telefone testando números. O mesmo código vale em todas as
-- tabelas, então a conversa continua ligada. Roda depois do retention-purge.sql, em comando separado (os dois alteram messages).
-- Chat com mensagem ou atendimento recente, ação externa em aberto ou análise na fila não é tocado; sintéticos também não.
WITH p AS (SELECT now() - make_interval(months => GREATEST($1::int, 12)) AS cutoff, NULLIF($2::text, '') AS ws, LEAST($3::int, 500) AS lim),
c AS (
    SELECT h.workspace_id, h.chat_id FROM chats h, p
     WHERE h.anonymized_at IS NULL AND NOT h.is_synthetic AND GREATEST(h.last_message_at, h.created_at, h.synced_at) < p.cutoff
       AND (p.ws IS NULL OR h.workspace_id = p.ws)
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.workspace_id = h.workspace_id AND m.chat_id = h.chat_id
                          AND COALESCE(m.sent_at, m.received_at) >= p.cutoff)
       AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.workspace_id = h.workspace_id AND i.chat_id = h.chat_id
                          AND GREATEST(i.start_at, i.transfer_at, i.resolved_at, i.synced_at) >= p.cutoff)
       AND NOT EXISTS (SELECT 1 FROM external_actions a WHERE a.workspace_id = h.workspace_id
                          AND a.status IN ('pending_approval', 'approved', 'executing', 'sending')
                          AND split_part(a.payload->>'path', '/', 4) = h.chat_id)
       AND NOT EXISTS (SELECT 1 FROM analysis_jobs j WHERE j.workspace_id = h.workspace_id AND j.subject_type = 'chat'
                          AND j.subject_id = h.chat_id AND j.status IN ('pending', 'running'))
     LIMIT (SELECT lim FROM p) FOR UPDATE OF h SKIP LOCKED
), o AS (
    -- Atendimento cujo chat nunca foi sincronizado: não há linha em chats, mas o identificador está aqui.
    SELECT DISTINCT i.workspace_id, i.chat_id FROM interactions i, p
     WHERE i.chat_id IS NOT NULL AND i.chat_id NOT LIKE '%anon-%'
       AND GREATEST(i.start_at, i.transfer_at, i.resolved_at, i.synced_at) < p.cutoff
       AND (p.ws IS NULL OR i.workspace_id = p.ws)
       AND NOT EXISTS (SELECT 1 FROM chats h WHERE h.workspace_id = i.workspace_id AND h.chat_id = i.chat_id)
       AND NOT EXISTS (SELECT 1 FROM interactions r WHERE r.workspace_id = i.workspace_id AND r.chat_id = i.chat_id
                          AND GREATEST(r.start_at, r.transfer_at, r.resolved_at, r.synced_at) >= p.cutoff)
     LIMIT (SELECT lim FROM p)
), map AS MATERIALIZED (
    -- Mantém o prefixo do canal (ou do agente, em chats de API); troca tudo que vem depois.
    SELECT q.workspace_id, q.chat_id,
           COALESCE(substring(q.chat_id FROM '^(public-api-[0-9A-Fa-f]{32}-|[0-9A-Fa-f]{32}-)'), '') || 'anon-' || gen_random_uuid()::text AS new_id
      FROM (SELECT * FROM c UNION ALL SELECT * FROM o) q
), h AS (
    -- messages_synced_at: o chat trocado não existe na API; não deve voltar à fila de busca de mensagens.
    UPDATE chats t SET chat_id = map.new_id, context_id = NULL, anonymized_at = now(),
                       messages_synced_at = COALESCE(t.last_message_at, now())
      FROM map WHERE t.workspace_id = map.workspace_id AND t.chat_id = map.chat_id
    RETURNING 1
), m AS (
    UPDATE messages t SET chat_id = map.new_id FROM map WHERE t.workspace_id = map.workspace_id AND t.chat_id = map.chat_id RETURNING 1
), i AS (
    UPDATE interactions t SET chat_id = map.new_id FROM map WHERE t.workspace_id = map.workspace_id AND t.chat_id = map.chat_id RETURNING 1
), j AS (
    UPDATE analysis_jobs t SET subject_id = map.new_id FROM map
     WHERE t.workspace_id = map.workspace_id AND t.subject_type = 'chat' AND t.subject_id = map.chat_id RETURNING 1
)
SELECT (SELECT count(*) FROM map) AS chats, (SELECT count(*) FROM m) AS chat_messages, (SELECT count(*) FROM i) AS chat_interactions,
       (SELECT count(*) FROM j) AS chat_jobs, GREATEST((SELECT count(*) FROM c), (SELECT count(*) FROM o)) >= (SELECT lim FROM p) AS more;
