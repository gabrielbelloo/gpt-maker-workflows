-- Devolve à fila, com espera, os eventos de um lote cuja gravação falhou. $1 [{id}]; $2 erro (mascarado).
UPDATE inbound_events e
   SET status = CASE WHEN e.attempts >= 10 THEN 'failed' ELSE 'retry' END,
       error = left($2, 300), locked_until = NULL,
       next_attempt_at = now() + LEAST(interval '5 minutes' * power(2, GREATEST(e.attempts - 1, 0)), interval '2 hours')
  FROM jsonb_to_recordset($1::jsonb) AS x(id bigint)
 WHERE e.id = x.id AND e.status = 'processing'
RETURNING e.id;
