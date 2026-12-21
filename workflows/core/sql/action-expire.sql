-- Antes de reivindicar ($1: só este workspace, ou vazio/NULL para todos; usado pelos testes):
-- (1) 'sending' com a trava vencida (o cliente começou o envio e a execução parou) vira 'uncertain': o efeito pode
--     ter acontecido, então nunca é repetida sozinha (escrita não idempotente); uma pessoa confere.
-- (2) 'executing' com a trava vencida nunca chegou a enviar (o cliente não marcou 'sending'): volta para 'approved'
--     até 3 tentativas; depois, 'failed'.
-- (3) Pendente ou aprovada fora do prazo vira 'expired' (alerta velho não é enviado).
WITH stuck AS (
    UPDATE external_actions
       SET status = 'uncertain', locked_until = NULL, claim_token = NULL, updated_at = now(),
           error = 'lock_expired: envio interrompido; conferir no serviço antes de repetir'
     WHERE status = 'sending' AND locked_until < now() AND (NULLIF($1::text, '') IS NULL OR workspace_id = $1::text)
    RETURNING id, workspace_id, action_type, status, error
), unsent AS (
    UPDATE external_actions
       SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'approved' END, locked_until = NULL, claim_token = NULL, updated_at = now(),
           error = CASE WHEN attempts >= 3 THEN 'max_attempts: execução interrompida antes do envio' ELSE error END
     WHERE status = 'executing' AND locked_until < now() AND (NULLIF($1::text, '') IS NULL OR workspace_id = $1::text)
    RETURNING id, workspace_id, action_type, status, error
), old AS (
    UPDATE external_actions
       SET status = 'expired', updated_at = now()
     WHERE status IN ('pending_approval', 'approved') AND expires_at <= now() AND (NULLIF($1::text, '') IS NULL OR workspace_id = $1::text)
    RETURNING id
)
SELECT (SELECT count(*) FROM stuck) AS uncertain, (SELECT count(*) FROM unsent WHERE status = 'approved') AS requeued,
       (SELECT count(*) FROM old) AS expired,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('action_id', id, 'workspace_id', workspace_id, 'action_type', action_type,
                                                     'outcome', status, 'error', error) ORDER BY id)
                   FROM (SELECT * FROM stuck UNION ALL SELECT * FROM unsent WHERE status = 'failed') p), '[]'::jsonb) AS problems;
