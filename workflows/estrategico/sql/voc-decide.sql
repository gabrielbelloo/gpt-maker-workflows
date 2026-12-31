-- Aplica as decisões de pessoas da aba "Categorias" (automação 7, D-079). $1: workspace;
-- $2: JSON [{id, decision: approve|merge|reject, name, key, target_id, by}]. name e key vazios: aprova com o nome que já tem.
-- Só junta a uma categoria aprovada que não esteja mudando na mesma rodada, e quem já apontava para a juntada passa a apontar para o
-- destino: não há corrente nem círculo. Nome que outra categoria já usa não é aplicado. Devolve os IDs aplicados.
WITH d AS (
    SELECT DISTINCT ON (x.id) x.id, x.decision, left(btrim(x.by), 100) AS who, x.target_id,
           COALESCE(NULLIF(btrim(x.name), ''), c.name) AS name, COALESCE(NULLIF(x.key, ''), c.name_key) AS name_key
      FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, name text, key text, target_id bigint, by text)
      JOIN voc_categories c ON c.workspace_id = $1::text AND c.category_id = x.id
     WHERE COALESCE(btrim(x.by), '') <> ''
     ORDER BY x.id
), ok AS (
    SELECT d.* FROM d
     WHERE (d.decision = 'approve' AND NOT EXISTS (SELECT 1 FROM voc_categories o WHERE o.workspace_id = $1::text AND o.name_key = d.name_key AND o.category_id <> d.id)
                                   AND NOT EXISTS (SELECT 1 FROM d o WHERE o.id <> d.id AND o.name_key = d.name_key))
        OR d.decision = 'reject'
        OR (d.decision = 'merge' AND d.target_id <> d.id AND NOT EXISTS (SELECT 1 FROM d o WHERE o.id = d.target_id)
            AND EXISTS (SELECT 1 FROM voc_categories o WHERE o.workspace_id = $1::text AND o.category_id = d.target_id AND o.status = 'approved'))
), u AS (
    UPDATE voc_categories c
       SET status = CASE n.decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'merged' END,
           merged_into = CASE WHEN n.decision = 'merge' THEN n.target_id END,
           name = CASE WHEN n.decision = 'approve' THEN n.name ELSE c.name END, name_key = CASE WHEN n.decision = 'approve' THEN n.name_key ELSE c.name_key END,
           decided_by = n.who, decided_at = now(), updated_at = now()
      FROM (SELECT k.category_id, COALESCE(own.decision, up.decision) AS decision, COALESCE(own.target_id, up.target_id) AS target_id, own.name, own.name_key, COALESCE(own.who, up.who) AS who
              FROM voc_categories k
              LEFT JOIN ok own ON own.id = k.category_id
              LEFT JOIN ok up ON up.id = k.merged_into AND up.decision = 'merge' AND own.id IS NULL
             WHERE k.workspace_id = $1::text AND (own.id IS NOT NULL OR up.id IS NOT NULL)) n
     WHERE c.workspace_id = $1::text AND c.category_id = n.category_id
    RETURNING c.category_id
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(ok.id::text ORDER BY ok.id) FROM ok), '[]'::jsonb) AS applied, (SELECT count(*) FROM u) AS changes;
