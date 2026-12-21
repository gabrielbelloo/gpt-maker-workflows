-- Reversão de 0006_retention (o conteúdo já expurgado não volta).
DROP TABLE maintenance_runs;
DROP TRIGGER messages_keep_purged ON messages;
DROP FUNCTION messages_keep_purged();
DROP INDEX processing_failures_retention;
DROP INDEX external_actions_retention;
DROP INDEX analyst_runs_retention;
DROP INDEX interaction_events_retention;
DROP INDEX inbound_events_retention;
DROP INDEX interactions_retention;
DROP INDEX messages_retention;
ALTER TABLE external_actions DROP COLUMN purged_at;
ALTER TABLE analyst_runs     DROP COLUMN purged_at;
ALTER TABLE inbound_events   DROP COLUMN purged_at;
ALTER TABLE messages         DROP COLUMN purged_at;
