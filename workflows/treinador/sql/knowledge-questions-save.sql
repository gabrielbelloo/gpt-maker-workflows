-- Registra perguntas sem resposta (automação 9, D-083). $1: JSON [{workspace_id, event_id, agent_id, question, norm}], já mascaradas.
-- A idêntica a outra que já tem grupo entra direto nele, sem gastar crédito. Repetir não muda nada.
WITH n AS (
    INSERT INTO unanswered_questions (workspace_id, agent_id, event_id, question, question_norm, asked_at, group_id)
    SELECT e.workspace_id, x.agent_id, e.id, x.question, x.norm, e.received_at, same.group_id
      FROM jsonb_to_recordset($1::jsonb) AS x(workspace_id text, event_id bigint, agent_id text, question text, norm text)
      JOIN inbound_events e ON e.id = x.event_id AND e.workspace_id = x.workspace_id
      LEFT JOIN LATERAL (SELECT q.group_id FROM unanswered_questions q
                          WHERE q.workspace_id = e.workspace_id AND q.agent_id = x.agent_id AND q.question_norm = x.norm AND x.norm <> '' AND q.group_id IS NOT NULL
                          ORDER BY q.id DESC LIMIT 1) same ON true
    ON CONFLICT (workspace_id, event_id) DO NOTHING
    RETURNING group_id
)
SELECT count(*) AS registered, count(group_id) AS repeated FROM n;
