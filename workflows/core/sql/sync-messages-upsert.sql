-- Grava mensagens lidas da API e o resultado por chat. Idempotente.
-- $1 workspace_id; $2 mensagens (JSON); $3 chats concluídos (JSON: chat_id, synced_through);
-- $4 chats com falha (JSON: chat_id) — ganham espera crescente (1 h, 2 h, 4 h... até 24 h).
-- Campos que só o webhook traz (from_ad, referral) e a origem (source) do primeiro registro são preservados.
WITH
m AS (
  INSERT INTO messages AS t (workspace_id, message_id, chat_id, role, message_type, text, media, sent_at, sequence,
                             agent_id, human_user_id, has_error, notification_type, source)
  SELECT $1, x.message_id, x.chat_id, x.role, x.message_type, x.text, x.media, x.sent_at, x.sequence,
         x.agent_id, x.human_user_id, x.has_error, x.notification_type, 'api'
  FROM jsonb_to_recordset($2::jsonb)
       AS x(message_id text, chat_id text, role text, message_type text, text text, media jsonb, sent_at timestamptz,
            sequence integer, agent_id text, human_user_id text, has_error boolean, notification_type text)
  ON CONFLICT (workspace_id, message_id) DO UPDATE
    SET chat_id = COALESCE(EXCLUDED.chat_id, t.chat_id), role = COALESCE(EXCLUDED.role, t.role),
        message_type = COALESCE(EXCLUDED.message_type, t.message_type), text = COALESCE(EXCLUDED.text, t.text),
        media = COALESCE(EXCLUDED.media, t.media), sent_at = COALESCE(EXCLUDED.sent_at, t.sent_at),
        sequence = COALESCE(EXCLUDED.sequence, t.sequence), agent_id = COALESCE(EXCLUDED.agent_id, t.agent_id),
        human_user_id = COALESCE(EXCLUDED.human_user_id, t.human_user_id), has_error = COALESCE(EXCLUDED.has_error, t.has_error),
        notification_type = COALESCE(EXCLUDED.notification_type, t.notification_type)
  RETURNING 1
),
h AS ( -- quem atende pela empresa: fica o nome da mensagem mais recente
  INSERT INTO attendants AS t (workspace_id, human_user_id, name, last_seen_at)
  SELECT DISTINCT ON (x.human_user_id) $1, x.human_user_id, x.human_user_name, x.sent_at
    FROM jsonb_to_recordset($2::jsonb) AS x(human_user_id text, human_user_name text, sent_at timestamptz)
   WHERE x.human_user_id IS NOT NULL AND x.human_user_name IS NOT NULL AND x.sent_at IS NOT NULL
   ORDER BY x.human_user_id, x.sent_at DESC
  ON CONFLICT (workspace_id, human_user_id) DO UPDATE SET name = EXCLUDED.name, last_seen_at = EXCLUDED.last_seen_at
   WHERE EXCLUDED.last_seen_at >= t.last_seen_at
  RETURNING 1
),
d AS (
  UPDATE chats AS c
     SET messages_synced_at = GREATEST(c.messages_synced_at, x.synced_through),
         messages_sync_attempts = 0, messages_sync_next_at = NULL
    FROM jsonb_to_recordset($3::jsonb) AS x(chat_id text, synced_through timestamptz)
   WHERE c.workspace_id = $1 AND c.chat_id = x.chat_id
  RETURNING 1
),
f AS (
  UPDATE chats AS c
     SET messages_sync_attempts = c.messages_sync_attempts + 1,
         messages_sync_next_at = now() + LEAST(interval '1 hour' * power(2, LEAST(c.messages_sync_attempts, 10)), interval '24 hours')
    FROM jsonb_to_recordset($4::jsonb) AS x(chat_id text)
   WHERE c.workspace_id = $1 AND c.chat_id = x.chat_id
  RETURNING 1
)
SELECT (SELECT count(*) FROM m) AS messages, (SELECT count(*) FROM d) AS chats, (SELECT count(*) FROM f) AS failed;
