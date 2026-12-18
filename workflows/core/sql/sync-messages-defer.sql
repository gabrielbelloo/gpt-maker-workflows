-- Adia chats cujo lote não pôde ser gravado (mesma espera crescente das falhas de leitura).
-- $1 workspace_id; $2 JSON: [{chat_id}].
UPDATE chats AS c
   SET messages_sync_attempts = c.messages_sync_attempts + 1,
       messages_sync_next_at = now() + LEAST(interval '1 hour' * power(2, LEAST(c.messages_sync_attempts, 10)), interval '24 hours')
  FROM jsonb_to_recordset($2::jsonb) AS x(chat_id text)
 WHERE c.workspace_id = $1 AND c.chat_id = x.chat_id
RETURNING c.chat_id;
