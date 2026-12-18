-- Grava cadastro e conversas lidos da API. Idempotente (ON CONFLICT).
-- $1 workspace_id; $2..$6 listas JSON: agentes, canais, contatos, atendimentos, chats.
-- Os CTEs veem o banco como estava antes do comando: agente novo de papel analyst/lab
-- só marca chats como sintéticos na execução seguinte.
WITH
a AS (
  INSERT INTO agents AS t (workspace_id, agent_id, name, agent_type, api_status, synced_at)
  SELECT $1, x.agent_id, x.name, x.agent_type, x.api_status, now()
  FROM jsonb_to_recordset($2::jsonb) AS x(agent_id text, name text, agent_type text, api_status text)
  ON CONFLICT (workspace_id, agent_id) DO UPDATE
    SET name = EXCLUDED.name, agent_type = EXCLUDED.agent_type, api_status = EXCLUDED.api_status, synced_at = EXCLUDED.synced_at
  RETURNING 1
),
ch AS (
  INSERT INTO channels AS t (workspace_id, channel_id, channel_type, name, agent_id, connected, synced_at)
  SELECT $1, x.channel_id, x.channel_type, x.name, x.agent_id, x.connected, now()
  FROM jsonb_to_recordset($3::jsonb) AS x(channel_id text, channel_type text, name text, agent_id text, connected boolean)
  ON CONFLICT (workspace_id, channel_id) DO UPDATE
    SET channel_type = EXCLUDED.channel_type, name = EXCLUDED.name, agent_id = EXCLUDED.agent_id,
        connected = EXCLUDED.connected, synced_at = EXCLUDED.synced_at
  RETURNING 1
),
co AS (
  INSERT INTO contacts AS t (workspace_id, contact_id, name, phone_e164, email, first_seen_at, last_seen_at, updated_at)
  SELECT $1, x.contact_id, x.name, x.phone_e164, x.email, x.first_seen_at, x.last_seen_at, now()
  FROM jsonb_to_recordset($4::jsonb)
       AS x(contact_id text, name text, phone_e164 text, email text, first_seen_at timestamptz, last_seen_at timestamptz)
  ON CONFLICT (workspace_id, contact_id) DO UPDATE
    SET name = COALESCE(EXCLUDED.name, t.name),
        phone_e164 = COALESCE(EXCLUDED.phone_e164, t.phone_e164),
        email = COALESCE(EXCLUDED.email, t.email),
        first_seen_at = LEAST(t.first_seen_at, EXCLUDED.first_seen_at),
        last_seen_at = GREATEST(t.last_seen_at, EXCLUDED.last_seen_at),
        updated_at = now()
  RETURNING 1
),
i AS (
  INSERT INTO interactions AS t (workspace_id, interaction_id, chat_id, agent_id, contact_id, channel_type, protocol, status,
                                 start_at, transfer_at, resolved_at, human_user_id, category_id, category_name, observation, synced_at)
  SELECT $1, x.interaction_id, x.chat_id, x.agent_id, x.contact_id, x.channel_type, x.protocol, x.status,
         x.start_at, x.transfer_at, x.resolved_at, x.human_user_id, x.category_id, x.category_name, x.observation, now()
  FROM jsonb_to_recordset($5::jsonb)
       AS x(interaction_id text, chat_id text, agent_id text, contact_id text, channel_type text, protocol text, status text,
            start_at timestamptz, transfer_at timestamptz, resolved_at timestamptz, human_user_id text,
            category_id text, category_name text, observation text)
  ON CONFLICT (workspace_id, interaction_id) DO UPDATE
    SET chat_id = COALESCE(EXCLUDED.chat_id, t.chat_id), agent_id = COALESCE(EXCLUDED.agent_id, t.agent_id),
        contact_id = COALESCE(EXCLUDED.contact_id, t.contact_id), channel_type = COALESCE(EXCLUDED.channel_type, t.channel_type),
        protocol = COALESCE(EXCLUDED.protocol, t.protocol), status = COALESCE(EXCLUDED.status, t.status),
        start_at = COALESCE(EXCLUDED.start_at, t.start_at), transfer_at = COALESCE(EXCLUDED.transfer_at, t.transfer_at),
        resolved_at = COALESCE(EXCLUDED.resolved_at, t.resolved_at), human_user_id = COALESCE(EXCLUDED.human_user_id, t.human_user_id),
        category_id = COALESCE(EXCLUDED.category_id, t.category_id), category_name = COALESCE(EXCLUDED.category_name, t.category_name),
        observation = COALESCE(EXCLUDED.observation, t.observation), synced_at = EXCLUDED.synced_at
  RETURNING 1
),
c AS (
  INSERT INTO chats AS t (workspace_id, chat_id, context_id, agent_id, channel_id, contact_id, chat_type, is_synthetic,
                          human_talk, finished, created_at, last_message_at, last_message_id, synced_at)
  SELECT $1, x.chat_id, x.context_id, x.agent_id, x.channel_id, x.contact_id, x.chat_type,
         COALESCE(x.context_id LIKE 'gptm-%', false)
           OR EXISTS (SELECT 1 FROM agents g WHERE g.workspace_id = $1 AND g.agent_id = x.agent_id AND g.role IN ('analyst', 'lab')),
         x.human_talk, x.finished, x.created_at, x.last_message_at, x.last_message_id, now()
  FROM jsonb_to_recordset($6::jsonb)
       AS x(chat_id text, context_id text, agent_id text, channel_id text, contact_id text, chat_type text,
            human_talk boolean, finished boolean, created_at timestamptz, last_message_at timestamptz, last_message_id text)
  ON CONFLICT (workspace_id, chat_id) DO UPDATE
    SET context_id = COALESCE(EXCLUDED.context_id, t.context_id),
        agent_id = COALESCE(EXCLUDED.agent_id, t.agent_id),
        channel_id = COALESCE(EXCLUDED.channel_id, t.channel_id),
        contact_id = COALESCE(EXCLUDED.contact_id, t.contact_id),
        chat_type = COALESCE(EXCLUDED.chat_type, t.chat_type),
        is_synthetic = t.is_synthetic OR EXCLUDED.is_synthetic,
        human_talk = COALESCE(EXCLUDED.human_talk, t.human_talk),
        finished = COALESCE(EXCLUDED.finished, t.finished),
        created_at = COALESCE(t.created_at, EXCLUDED.created_at),
        last_message_id = CASE WHEN t.last_message_at IS NULL OR EXCLUDED.last_message_at >= t.last_message_at
                               THEN EXCLUDED.last_message_id ELSE t.last_message_id END,
        last_message_at = GREATEST(t.last_message_at, EXCLUDED.last_message_at),
        synced_at = EXCLUDED.synced_at
  RETURNING 1
)
SELECT (SELECT count(*) FROM a) AS agents, (SELECT count(*) FROM ch) AS channels, (SELECT count(*) FROM co) AS contacts,
       (SELECT count(*) FROM i) AS interactions, (SELECT count(*) FROM c) AS chats;
