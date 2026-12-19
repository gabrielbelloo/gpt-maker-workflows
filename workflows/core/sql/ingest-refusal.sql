-- Registra uma recusa sem cliente identificado (segredo inválido, evento fora da lista), no máximo uma vez
-- por hora por motivo: chamadas sem autenticação não podem inundar processing_failures. Nunca registra o segredo.
-- $1 motivo (invalid_secret | unknown_event), $2 nome do evento (só letras, ou 'desconhecido').
INSERT INTO processing_failures (workflow, node, error_class, error_message, input_ref)
SELECT 'GPTM | CORE | INGESTAO | WEBHOOK', 'Registrar evento', 'permanent',
       'WEBHOOK permanent ' || $1 || ': evento ' || $2 || ' recusado (um registro por motivo por hora; segredo nunca registrado)',
       'webhook:' || $1
WHERE NOT EXISTS (SELECT 1 FROM processing_failures
                   WHERE input_ref = 'webhook:' || $1 AND created_at > now() - interval '1 hour')
RETURNING id;
