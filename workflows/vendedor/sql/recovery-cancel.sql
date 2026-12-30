-- Encerra retomadas que perderam o sentido (automação 2, D-075). $1: só este workspace, ou vazio/NULL para todos.
-- Motivos: oportunidade fechada, pedido de não contato, ou o cliente escreveu depois (nesta ou em outra conversa da mesma pessoa).
-- Rascunho em andamento é cancelado; mensagem ainda não enviada sai da fila. O que já foi enviado não muda.
-- A última barreira não é esta: ACAO | EXECUTOR confere a resposta no banco a cada minuto e na API antes de cada envio.
WITH live AS (
    SELECT r.workspace_id, r.id, r.status, r.job_id, r.action_id, o.chat_id,
           CASE WHEN o.status <> 'open' THEN 'opportunity_closed'
                WHEN EXISTS (SELECT 1 FROM contact_opt_outs x JOIN chat_people q ON q.workspace_id = x.workspace_id AND q.chat_id = x.chat_id
                              WHERE x.workspace_id = r.workspace_id AND x.revoked_at IS NULL AND q.person_key = p.person_key) THEN 'opted_out'
                WHEN EXISTS (SELECT 1 FROM chat_people q JOIN messages m ON m.workspace_id = q.workspace_id AND m.chat_id = q.chat_id
                              WHERE q.workspace_id = r.workspace_id AND q.person_key = p.person_key AND m.role = 'user'
                                AND m.sent_at > r.baseline_at + interval '1 minute') THEN 'customer_replied' END AS why
      FROM recovery_attempts r
      JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id
      JOIN chat_people p ON p.workspace_id = o.workspace_id AND p.chat_id = o.chat_id
      LEFT JOIN external_actions a ON a.workspace_id = r.workspace_id AND a.id = r.action_id
     WHERE (r.status = 'drafting' OR (r.status = 'proposed' AND a.status IN ('pending_approval', 'approved')))
       AND (NULLIF($1::text, '') IS NULL OR r.workspace_id = $1::text)
), d AS (
    UPDATE recovery_attempts r SET status = 'cancelled', reason = live.why, updated_at = now()
      FROM live WHERE r.workspace_id = live.workspace_id AND r.id = live.id AND live.why IS NOT NULL AND r.status = 'drafting'
    RETURNING r.workspace_id, r.job_id, live.chat_id
), j AS (
    -- Análise que ainda não começou não gasta crédito; a que já começou termina e é ignorada.
    UPDATE analysis_jobs j SET status = 'skipped', last_error = 'retomada cancelada', finished_at = now(), updated_at = now()
      FROM d WHERE j.workspace_id = d.workspace_id AND j.job_type = 'recovery_draft' AND j.subject_type = 'chat' AND j.subject_id = d.chat_id AND j.id >= d.job_id AND j.status = 'pending'
    RETURNING 1
), a AS (
    UPDATE external_actions a SET status = 'cancelled', error = live.why, updated_at = now()
      FROM live WHERE a.workspace_id = live.workspace_id AND a.id = live.action_id AND live.why IS NOT NULL AND a.status IN ('pending_approval', 'approved')
    RETURNING 1
)
SELECT (SELECT count(*) FROM d) AS drafts_cancelled, (SELECT count(*) FROM j) AS analyses_avoided, (SELECT count(*) FROM a) AS messages_cancelled;
