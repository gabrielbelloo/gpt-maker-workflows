-- Acompanha os pedidos de treinamento e as perguntas que voltam (automação 9, D-083). $1: só este workspace, ou vazio/NULL para todos.
-- Treinamento criado: o grupo fica resolvido. Pedido rejeitado: descartado. Resolvido com a mesma pergunta mais de 10 minutos depois (o agente
-- leva um tempo para aprender), ou pedido que venceu e a pergunta voltou: reabre e pede uma análise nova. Descartado não volta sozinho.
WITH last AS MATERIALIZED (
    SELECT DISTINCT ON (k.workspace_id, k.group_id) k.workspace_id, k.group_id, a.status, a.approved_by, a.approved_at, a.executed_at, a.updated_at
      FROM knowledge_suggestions k LEFT JOIN external_actions a ON a.workspace_id = k.workspace_id AND a.id = k.action_id
     WHERE NULLIF($1::text, '') IS NULL OR k.workspace_id = $1::text
     ORDER BY k.workspace_id, k.group_id, k.id DESC
), closed AS (
    UPDATE question_groups g SET status = CASE last.status WHEN 'executed' THEN 'resolved' ELSE 'dismissed' END, decided_by = last.approved_by,
           decided_at = CASE last.status WHEN 'executed' THEN last.executed_at ELSE last.approved_at END, updated_at = now()
      FROM last WHERE g.workspace_id = last.workspace_id AND g.id = last.group_id AND g.status = 'open' AND last.status IN ('executed', 'rejected')
       AND COALESCE(last.executed_at, last.approved_at) > COALESCE(g.reopened_at, '-infinity')
    RETURNING 1
), back AS (
    UPDATE question_groups g SET status = 'open', reopened_at = now(), updated_at = now()
      FROM (SELECT o.workspace_id, o.id FROM question_groups o LEFT JOIN last ON last.workspace_id = o.workspace_id AND last.group_id = o.id
             WHERE (NULLIF($1::text, '') IS NULL OR o.workspace_id = $1::text)
               AND EXISTS (SELECT 1 FROM unanswered_questions q WHERE q.workspace_id = o.workspace_id AND q.group_id = o.id
                              AND q.asked_at > CASE WHEN o.status = 'resolved' THEN o.decided_at + interval '10 minutes'
                                                    WHEN o.status = 'open' AND last.status = 'expired' AND last.updated_at > COALESCE(o.reopened_at, '-infinity') THEN last.updated_at END)) x
     WHERE g.workspace_id = x.workspace_id AND g.id = x.id
    RETURNING 1
)
SELECT (SELECT count(*) FROM closed) AS closed, (SELECT count(*) FROM back) AS reopened;
