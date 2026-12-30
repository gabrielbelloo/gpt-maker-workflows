-- Reversão da 0013: apaga as retomadas e os pedidos de não contato. Ação cancelada vira vencida (nenhuma das duas é enviada).
DROP VIEW chat_people;
DROP TABLE contact_opt_outs;
DROP TABLE recovery_attempts;
UPDATE external_actions SET status = 'expired' WHERE status = 'cancelled';
ALTER TABLE external_actions DROP CONSTRAINT external_actions_status_check;
ALTER TABLE external_actions ADD CONSTRAINT external_actions_status_check
    CHECK (status IN ('pending_approval', 'approved', 'executing', 'sending', 'executed', 'failed', 'rejected', 'expired', 'uncertain', 'suppressed'));
ALTER TABLE external_actions DROP COLUMN cancel_if_customer_after;
