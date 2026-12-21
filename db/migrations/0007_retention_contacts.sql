-- 0007: anonimização de contatos e conversas sem atividade há mais de 12 meses (decisão do usuário em 2026-12-21, D-061).
-- Apaga nome, telefone e e-mail do contato e o contextId (pode ser o telefone) dos eventos de atendimento antigos;
-- mantém as linhas e os IDs internos do GPT Maker (indicadores e vínculos seguem valendo).
-- Atividade do contato = a data mais recente conhecida (conservador): GREATEST(last_seen_at, first_seen_at, updated_at).
-- A sincronização só regrava quem voltou a ter atividade. chats.context_id não é anonimizado: em chats de API ele
-- está dentro do próprio chat_id (chave em várias tabelas) e serve para casar webhooks (limitação da D-061).
-- Índices de varredura global por data, como os de 0006 (exceção da D-059). Reversão: 0007_retention_contacts.down.sql
CREATE INDEX contacts_retention ON contacts ((GREATEST(last_seen_at, first_seen_at, updated_at)))
    WHERE name IS NOT NULL OR phone_e164 IS NOT NULL OR email IS NOT NULL;
DROP INDEX interaction_events_retention;
CREATE INDEX interaction_events_retention ON interaction_events (received_at) WHERE details IS NOT NULL OR context_id IS NOT NULL;
