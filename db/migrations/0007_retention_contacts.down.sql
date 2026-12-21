-- Reversão de 0007_retention_contacts (o que já foi anonimizado não volta).
DROP INDEX interaction_events_retention;
CREATE INDEX interaction_events_retention ON interaction_events (received_at) WHERE details IS NOT NULL;
DROP INDEX contacts_retention;
