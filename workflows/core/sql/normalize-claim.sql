-- Reivindica um lote de eventos a normalizar (pendentes, em espera vencida ou presos há mais de 5 min).
-- $1 tamanho do lote. SKIP LOCKED: duas execuções simultâneas nunca pegam o mesmo evento.
UPDATE inbound_events AS e
   SET status = 'processing', attempts = e.attempts + 1, locked_until = now() + interval '5 minutes'
 WHERE e.id IN (
   SELECT id FROM inbound_events
    WHERE (status IN ('pending', 'retry') AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
       OR (status = 'processing' AND locked_until < now() AND attempts < 10)
    ORDER BY received_at, id
    LIMIT $1
    FOR UPDATE SKIP LOCKED)
RETURNING e.id, e.workspace_id, e.event_type, e.payload, e.received_at, e.attempts;
