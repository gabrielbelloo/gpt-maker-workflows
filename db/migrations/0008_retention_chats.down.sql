-- Reversão de 0008_retention_chats (o que já foi trocado não volta).
DROP INDEX interactions_chat_retention;
DROP INDEX chats_retention;
ALTER TABLE chats DROP COLUMN anonymized_at;
