-- Reversão da 0015: perde o tipo das notificações já lidas (a API devolve de novo) e os nomes dos atendentes.
DROP TABLE attendants;
ALTER TABLE messages DROP COLUMN notification_type;
