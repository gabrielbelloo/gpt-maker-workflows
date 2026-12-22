-- 0008: troca do identificador de chats sem atividade há mais de 12 meses (decisão do usuário em 2026-12-22, D-064).
-- No WhatsApp o chat_id é "<id do canal>-<telefone>" (amostra real); em chats de API termina no contextId do cliente.
-- A retenção troca essa parte por um código aleatório, igual em todas as tabelas (retention-chats.sql).
-- Índices de varredura global por data, como os de 0006 e 0007 (exceção da D-059). Reversão: 0008_retention_chats.down.sql
ALTER TABLE chats ADD COLUMN anonymized_at timestamptz;
CREATE INDEX chats_retention ON chats ((GREATEST(last_message_at, created_at, synced_at)))
    WHERE anonymized_at IS NULL AND NOT is_synthetic;
CREATE INDEX interactions_chat_retention ON interactions ((GREATEST(start_at, transfer_at, resolved_at, synced_at)))
    WHERE chat_id IS NOT NULL AND chat_id NOT LIKE '%anon-%';
