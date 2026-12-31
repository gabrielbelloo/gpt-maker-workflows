-- Análises de atendimentos encerrados prontas e ainda não aproveitadas, com os fatos que a IA não decide (automação 4, D-076).
-- $1: só este workspace, ou vazio/NULL para todos os clientes ativos; $2: máximo de análises por rodada.
-- As mensagens são as do atendimento (1 min de folga, como em analysis-subjects.sql). A análise só é agendada depois que a
-- sincronização leu a conversa até o fim: a resposta de uma pessoa da empresa só chega por ela.
-- human_replied não compara com o horário da transferência: já houve resposta 148 s antes do transferAt registrado (teste).
WITH j AS MATERIALIZED (
    SELECT a.id, a.workspace_id, a.result_run_id, a.finished_at, i.interaction_id, i.chat_id, i.start_at, i.resolved_at, i.transfer_at, h.context_id
      FROM analysis_jobs a
      JOIN tenants t ON t.workspace_id = a.workspace_id AND t.status = 'active'
      JOIN tenant_configs c ON c.workspace_id = a.workspace_id AND c.active
      LEFT JOIN interactions i ON i.workspace_id = a.workspace_id AND i.interaction_id = a.subject_id
      LEFT JOIN chats h ON h.workspace_id = i.workspace_id AND h.chat_id = i.chat_id
     WHERE a.job_type = 'unresolved' AND a.subject_type = 'interaction' AND a.status = 'done' AND a.consumed_at IS NULL
       AND (NULLIF($1::text, '') IS NULL OR a.workspace_id = $1::text)
     ORDER BY a.finished_at, a.id
     LIMIT $2::int
), people AS MATERIALIZED (
    SELECT p.* FROM chat_people p WHERE p.workspace_id IN (SELECT workspace_id FROM j)
), previous AS ( -- atendimentos da mesma pessoa nos 7 dias antes de este começar
    SELECT j.id, jsonb_agg(o.interaction_id) AS ids
      FROM j
      JOIN people me ON me.workspace_id = j.workspace_id AND me.chat_id = j.chat_id
      JOIN people them ON them.workspace_id = me.workspace_id AND them.person_key = me.person_key
      JOIN interactions o ON o.workspace_id = them.workspace_id AND o.chat_id = them.chat_id AND o.interaction_id <> j.interaction_id AND o.status = 'RESOLVED'
       AND o.resolved_at < j.resolved_at AND o.resolved_at >= COALESCE(j.start_at, j.resolved_at) - interval '7 days'
     GROUP BY j.id
)
SELECT j.id AS job_id, j.workspace_id, r.output, f.last_role, COALESCE(f.customer_ids, '[]'::jsonb) AS customer_message_ids,
       -- transferAt só aparece quando uma pessoa assume (teste): o pedido em si vem da notificação da conversa ou do webhook onTransfer.
       (j.transfer_at IS NOT NULL OR COALESCE(f.requested, false) OR EXISTS (SELECT 1 FROM interaction_events x
          WHERE x.workspace_id = j.workspace_id AND x.event_type = 'onTransfer' AND x.context_id = j.context_id
            AND x.occurred_at BETWEEN COALESCE(j.start_at, j.resolved_at) - interval '1 minute' AND j.resolved_at + interval '1 minute')) AS transferred,
       COALESCE(f.human, false) AS human_replied, COALESCE(p.ids, '[]'::jsonb) AS previous_ids
  FROM j
  LEFT JOIN analyst_runs r ON r.workspace_id = j.workspace_id AND r.id = j.result_run_id
  LEFT JOIN previous p ON p.id = j.id
  LEFT JOIN LATERAL (
        SELECT (array_agg(m.role ORDER BY m.sent_at DESC, m.sequence DESC NULLS LAST) FILTER (WHERE m.role IN ('user', 'assistant')))[1] AS last_role,
               bool_or(m.human_user_id IS NOT NULL AND m.role = 'assistant') AS human, -- assumir não é responder
               bool_or(m.notification_type LIKE 'TRANSFER\_%' AND m.notification_type <> 'TRANSFER_AGENT') AS requested, jsonb_agg(m.message_id ORDER BY m.sent_at) FILTER (WHERE m.role = 'user') AS customer_ids
          FROM messages m
         WHERE m.workspace_id = j.workspace_id AND m.chat_id = j.chat_id
           AND m.sent_at BETWEEN COALESCE(j.start_at, '-infinity') - interval '1 minute' AND j.resolved_at + interval '1 minute') f ON true
 ORDER BY j.finished_at, j.id;
