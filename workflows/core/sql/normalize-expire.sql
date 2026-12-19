-- Encerra eventos presos em processamento depois de 10 tentativas (a execução morreu várias vezes no meio).
UPDATE inbound_events
   SET status = 'failed', error = COALESCE(error, 'max_attempts'), locked_until = NULL, processed_at = now()
 WHERE status = 'processing' AND locked_until < now() AND attempts >= 10
RETURNING id;
