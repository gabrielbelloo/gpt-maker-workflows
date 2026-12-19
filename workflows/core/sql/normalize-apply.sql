-- Grava o resultado da normalização e marca cada evento. Idempotente (reprocessar não duplica).
-- O workflow chama uma vez por evento, para que um evento recusado pelo banco não derrube os outros.
-- $1 mensagens, $2 eventos de atendimento, $3 atendimentos, $4 processados sem entidade [{id}], $5 falhas [{id, error}],
-- $6 id do evento (devolvido para o workflow saber quais gravaram).
-- Mensagem cujo chat ainda não existe (a sincronização cria) espera: 5 min, 10, 20... até 2 h; falha após 10 tentativas.
WITH
mr AS (
  SELECT x.*,
         (SELECT c.chat_id FROM chats c
           WHERE c.workspace_id = x.workspace_id AND (c.chat_id = x.context_id OR c.context_id = x.context_id)
           ORDER BY (c.chat_id = x.context_id) DESC, c.last_message_at DESC NULLS LAST
           LIMIT 1) AS chat_id
  FROM jsonb_to_recordset($1::jsonb)
       AS x(event_id bigint, workspace_id text, message_id text, context_id text, agent_id text, role text, text text,
            media jsonb, sent_at timestamptz, from_ad boolean, referral jsonb)
),
m AS (
  INSERT INTO messages AS t (workspace_id, message_id, chat_id, role, text, media, sent_at, agent_id, from_ad, referral, source)
  SELECT DISTINCT ON (workspace_id, message_id)
         workspace_id, message_id, chat_id, role, text, media, sent_at, agent_id, from_ad, referral, 'webhook'
  FROM mr WHERE chat_id IS NOT NULL
  ORDER BY workspace_id, message_id, event_id
  ON CONFLICT (workspace_id, message_id) DO UPDATE
    -- Origem só vem do webhook; o resto a API (sincronização) já pode ter gravado: não sobrescrever.
    SET from_ad = COALESCE(EXCLUDED.from_ad, t.from_ad), referral = COALESCE(EXCLUDED.referral, t.referral),
        role = COALESCE(t.role, EXCLUDED.role), text = COALESCE(t.text, EXCLUDED.text), media = COALESCE(t.media, EXCLUDED.media),
        sent_at = COALESCE(t.sent_at, EXCLUDED.sent_at), agent_id = COALESCE(t.agent_id, EXCLUDED.agent_id)
  RETURNING 1
),
ier AS (
  SELECT * FROM jsonb_to_recordset($2::jsonb)
       AS x(event_id bigint, workspace_id text, event_type text, interaction_id text, context_id text, agent_id text,
            channel_id text, occurred_at timestamptz, received_at timestamptz, details jsonb)
),
ie AS (
  INSERT INTO interaction_events (workspace_id, dedupe_key, inbound_event_id, event_type, interaction_id, context_id, agent_id,
                                  channel_id, occurred_at, received_at, details)
  SELECT workspace_id, 'inbound:' || event_id, event_id, event_type, interaction_id, context_id, agent_id,
         channel_id, occurred_at, received_at, details
  FROM ier
  ON CONFLICT (workspace_id, dedupe_key) DO NOTHING
  RETURNING 1
),
it AS (
  -- Um registro por atendimento: status só avança RUNNING → WAITING → RESOLVED (ordem de chegada não importa).
  INSERT INTO interactions AS t (workspace_id, interaction_id, agent_id, channel_type, protocol, status, start_at, transfer_at,
                                 resolved_at, human_user_id, category_name, observation)
  SELECT DISTINCT ON (workspace_id, interaction_id)
         workspace_id, interaction_id, agent_id, channel_type, protocol, status, start_at, transfer_at,
         resolved_at, human_user_id, category_name, observation
  FROM jsonb_to_recordset($3::jsonb)
       AS x(event_id bigint, workspace_id text, interaction_id text, agent_id text, channel_type text, protocol text, status text,
            start_at timestamptz, transfer_at timestamptz, resolved_at timestamptz, human_user_id text, category_name text, observation text)
  ORDER BY workspace_id, interaction_id, array_position(ARRAY['RUNNING', 'WAITING', 'RESOLVED'], status) DESC NULLS LAST, event_id DESC
  ON CONFLICT (workspace_id, interaction_id) DO UPDATE
    SET agent_id = COALESCE(t.agent_id, EXCLUDED.agent_id), channel_type = COALESCE(t.channel_type, EXCLUDED.channel_type),
        protocol = COALESCE(t.protocol, EXCLUDED.protocol),
        status = COALESCE((ARRAY['RUNNING', 'WAITING', 'RESOLVED'])[NULLIF(GREATEST(
                     COALESCE(array_position(ARRAY['RUNNING', 'WAITING', 'RESOLVED'], t.status), 0),
                     COALESCE(array_position(ARRAY['RUNNING', 'WAITING', 'RESOLVED'], EXCLUDED.status), 0)), 0)],
                   t.status, EXCLUDED.status),
        start_at = COALESCE(t.start_at, EXCLUDED.start_at), transfer_at = COALESCE(t.transfer_at, EXCLUDED.transfer_at),
        resolved_at = COALESCE(t.resolved_at, EXCLUDED.resolved_at), human_user_id = COALESCE(t.human_user_id, EXCLUDED.human_user_id),
        category_name = COALESCE(t.category_name, EXCLUDED.category_name), observation = COALESCE(t.observation, EXCLUDED.observation)
  RETURNING 1
),
ok_ids AS (
  SELECT x.id FROM jsonb_to_recordset($4::jsonb) AS x(id bigint)
  UNION SELECT event_id FROM ier
  UNION SELECT event_id FROM mr WHERE chat_id IS NOT NULL
),
done AS (
  UPDATE inbound_events e
     SET status = 'processed', processed_at = now(), locked_until = NULL, next_attempt_at = NULL, error = NULL
   WHERE e.id IN (SELECT id FROM ok_ids) AND e.status = 'processing'
  RETURNING 1
),
wait AS (
  UPDATE inbound_events e
     SET status = CASE WHEN e.attempts >= 10 THEN 'failed' ELSE 'retry' END,
         error = 'chat_unresolved', locked_until = NULL,
         next_attempt_at = now() + LEAST(interval '5 minutes' * power(2, GREATEST(e.attempts - 1, 0)), interval '2 hours'),
         processed_at = CASE WHEN e.attempts >= 10 THEN now() END
   WHERE e.id IN (SELECT event_id FROM mr WHERE chat_id IS NULL) AND e.id NOT IN (SELECT id FROM ok_ids) AND e.status = 'processing'
  RETURNING 1
),
f AS (
  UPDATE inbound_events e
     SET status = 'failed', error = left(x.error, 300), locked_until = NULL, processed_at = now()
    FROM jsonb_to_recordset($5::jsonb) AS x(id bigint, error text)
   WHERE e.id = x.id AND e.status = 'processing'
  RETURNING 1
)
SELECT $6::bigint AS event_id, (SELECT count(*) FROM m) AS messages, (SELECT count(*) FROM ie) AS interaction_events, (SELECT count(*) FROM it) AS interactions,
       (SELECT count(*) FROM done) AS processed, (SELECT count(*) FROM wait) AS waiting, (SELECT count(*) FROM f) AS failed;
