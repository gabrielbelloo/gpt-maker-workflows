-- Aplica o que uma pessoa marcou na aba "Perguntas sem resposta" (automação 9, D-083). $1: workspace; $2: JSON [{id, decision, by, value}].
--   text: usar o texto da pessoa (vira outro pedido na aba Aprovações); resolved / dismissed: encerra; open: reabre e pede uma análise nova.
-- Encerrar ou trocar o texto cancela o pedido que ainda esperava decisão; treinamento já criado não é tocado. Devolve os IDs alterados.
WITH d AS MATERIALIZED (
    SELECT DISTINCT ON (x.id) x.id, x.decision, left(btrim(x.by), 100) AS who, btrim(x.value) AS value
      FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, by text, value text)
     WHERE x.decision IN ('text', 'resolved', 'dismissed', 'open') AND COALESCE(btrim(x.by), '') <> '' AND (x.decision <> 'text' OR length(btrim(x.value)) BETWEEN 15 AND 1000)
     ORDER BY x.id
), last AS MATERIALIZED (
    SELECT DISTINCT ON (k.group_id) k.* FROM knowledge_suggestions k JOIN d ON d.id = k.group_id WHERE k.workspace_id = $1::text ORDER BY k.group_id, k.id DESC
), u AS (
    UPDATE question_groups g SET status = CASE WHEN d.decision = 'text' THEN 'open' ELSE d.decision END, decided_by = d.who, decided_at = now(), updated_at = now(),
           reopened_at = CASE WHEN d.decision = 'open' THEN now() ELSE g.reopened_at END
      FROM d LEFT JOIN last ON last.group_id = d.id
     WHERE g.workspace_id = $1::text AND g.id = d.id
       AND CASE WHEN d.decision = 'text' THEN last.id IS NULL OR last.author = 'ai' OR last.draft_text <> d.value OR g.status <> 'open' ELSE g.status <> d.decision END
    RETURNING g.id, d.decision, d.who, d.value
), s AS ( -- a hora do relógio: fica depois de um reopened_at gravado na mesma transação
    INSERT INTO knowledge_suggestions (workspace_id, group_id, author, cause, explanation, draft_text, creates_training, created_by, created_at)
    SELECT $1::text, u.id, 'person', last.cause, last.explanation, u.value, true, u.who, clock_timestamp() FROM u LEFT JOIN last ON last.group_id = u.id WHERE u.decision = 'text'
    RETURNING 1
), c AS (
    UPDATE external_actions a SET status = 'cancelled', error = CASE WHEN u.decision = 'text' THEN 'training_replaced' ELSE 'group_closed' END, updated_at = now()
      FROM u JOIN knowledge_suggestions k ON k.workspace_id = $1::text AND k.group_id = u.id
     WHERE a.workspace_id = $1::text AND a.id = k.action_id AND a.status IN ('pending_approval', 'approved')
    RETURNING 1
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(id::text ORDER BY id) FROM u), '[]'::jsonb) AS applied, (SELECT count(*) FROM s) AS texts, (SELECT count(*) FROM c) AS cancelled;
