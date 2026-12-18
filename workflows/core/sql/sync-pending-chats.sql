-- Chats cujas mensagens ainda não cobrem a última atividade, fora da espera de nova tentativa.
-- $1 workspace_id, $2 limite por execução. synced_through_ms: até onde marcar se a leitura terminar bem
-- (chat sem data de atividade usa a criação ou agora, para não ficar pendente para sempre).
SELECT chat_id,
       (extract(epoch FROM COALESCE(last_message_at, created_at, now())) * 1000)::bigint AS synced_through_ms,
       (extract(epoch FROM messages_synced_at) * 1000)::bigint AS messages_synced_ms
FROM chats
WHERE workspace_id = $1
  AND (messages_synced_at IS NULL OR messages_synced_at < last_message_at)
  AND (messages_sync_next_at IS NULL OR messages_sync_next_at <= now())
ORDER BY last_message_at DESC NULLS LAST
LIMIT $2;
