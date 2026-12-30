-- Antes de reivindicar ($1: só este workspace, ou vazio/NULL para todos; usado pelos testes):
-- (1) 'sending' com a trava vencida (o cliente começou o envio e a execução parou) vira 'uncertain': o efeito pode
--     ter acontecido, então nunca é repetida sozinha (escrita não idempotente); uma pessoa confere.
-- (2) 'executing' com a trava vencida nunca chegou a enviar (o cliente não marcou 'sending'): volta para 'approved'
--     até 3 tentativas; depois, 'failed'.
-- (3) Pendente ou aprovada fora do prazo vira 'expired' (alerta velho não é enviado).
-- (4) Pendente ou aprovada com cancel_if_customer_after, e o cliente já escreveu depois disso: 'cancelled' (D-075). Folga de
--     1 minuto: a hora da mesma mensagem pode mudar um pouco entre o webhook e a API.
-- (5) Mensagem para quem pediu para não ser contatado, em qualquer conversa da pessoa: 'cancelled', de qualquer automação.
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
), replied AS (
    UPDATE external_actions a
       SET status = 'cancelled', error = 'customer_replied', updated_at = now()
     WHERE a.status IN ('pending_approval', 'approved') AND a.expires_at > now() AND a.cancel_if_customer_after IS NOT NULL
       AND (NULLIF($1::text, '') IS NULL OR a.workspace_id = $1::text)
       AND EXISTS (SELECT 1 FROM messages m WHERE m.workspace_id = a.workspace_id AND m.chat_id = split_part(a.payload->>'path', '/', 4)
                      AND m.role = 'user' AND m.sent_at > a.cancel_if_customer_after + interval '1 minute')
    RETURNING a.id
), opted AS (
    UPDATE external_actions a
       SET status = 'cancelled', error = 'opted_out', updated_at = now()
      FROM chat_people p
     WHERE a.status IN ('pending_approval', 'approved') AND a.expires_at > now() AND a.action_type = 'send_message'
       AND (NULLIF($1::text, '') IS NULL OR a.workspace_id = $1::text) AND a.id NOT IN (SELECT id FROM replied)
       AND p.workspace_id = a.workspace_id AND p.chat_id = split_part(a.payload->>'path', '/', 4)
       AND EXISTS (SELECT 1 FROM contact_opt_outs x JOIN chat_people q ON q.workspace_id = x.workspace_id AND q.chat_id = x.chat_id
                    WHERE x.workspace_id = a.workspace_id AND x.revoked_at IS NULL AND q.person_key = p.person_key)
    RETURNING a.id
)
SELECT (SELECT count(*) FROM stuck) AS uncertain, (SELECT count(*) FROM unsent WHERE status = 'approved') AS requeued,
       (SELECT count(*) FROM old) AS expired,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('action_id', id, 'workspace_id', workspace_id, 'action_type', action_type,
                                                     'outcome', status, 'error', error) ORDER BY id)
                   FROM (SELECT * FROM stuck UNION ALL SELECT * FROM unsent WHERE status = 'failed') p), '[]'::jsonb) AS problems,
       (SELECT count(*) FROM replied) + (SELECT count(*) FROM opted) AS cancelled;
