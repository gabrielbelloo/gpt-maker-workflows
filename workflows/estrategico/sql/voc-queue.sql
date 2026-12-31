-- Categorias por cliente ativo, para a aba "Categorias" (automação 7, D-079). $1: só este workspace, ou vazio/NULL para todos.
-- Aprovadas: todas. Sugeridas: só as citadas por pelo menos rules.voc.min_people clientes diferentes (padrão 2). Recusadas e juntadas:
-- 30 dias, para dar tempo de desfazer. Até 400 por cliente. Os números são dos últimos 28 dias.
WITH t AS (
    SELECT t.workspace_id, COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet,
           LEAST(GREATEST(COALESCE((g.config->'rules'->'voc'->>'min_people')::int, 2), 1), 100) AS min_people
      FROM tenants t
      JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
), m AS (
    SELECT m.workspace_id, m.category_id, count(DISTINCT m.person_key) AS ever,
           count(DISTINCT m.person_key) FILTER (WHERE m.said_at > now() - interval '28 days') AS people,
           count(DISTINCT m.person_key) FILTER (WHERE m.said_at > now() - interval '28 days' AND m.kind = 'complaint') AS complaint,
           count(DISTINCT m.person_key) FILTER (WHERE m.said_at > now() - interval '28 days' AND m.kind = 'difficulty') AS difficulty,
           count(DISTINCT m.person_key) FILTER (WHERE m.said_at > now() - interval '28 days' AND m.kind = 'need') AS need,
           count(DISTINCT m.person_key) FILTER (WHERE m.said_at > now() - interval '28 days' AND m.kind = 'praise') AS praise,
           (array_agg(m.summary ORDER BY m.said_at DESC, m.id DESC) FILTER (WHERE m.summary IS NOT NULL))[1:3] AS examples
      FROM voc_mentions m JOIN t ON t.workspace_id = m.workspace_id
     GROUP BY m.workspace_id, m.category_id
), c AS (
    SELECT c.*, d.name AS merged_name, m.people, m.complaint, m.difficulty, m.need, m.praise, m.examples,
           row_number() OVER (PARTITION BY c.workspace_id ORDER BY c.status = 'approved' DESC, c.status = 'suggested' DESC, m.people DESC NULLS LAST, c.category_id) AS n
      FROM voc_categories c
      JOIN t ON t.workspace_id = c.workspace_id
      LEFT JOIN m ON m.workspace_id = c.workspace_id AND m.category_id = c.category_id
      LEFT JOIN voc_categories d ON d.workspace_id = c.workspace_id AND d.category_id = c.merged_into
     WHERE c.status = 'approved' OR (c.status = 'suggested' AND m.ever >= t.min_people) OR (c.status IN ('rejected', 'merged') AND c.decided_at > now() - interval '30 days')
), q AS (
    SELECT c.workspace_id, jsonb_agg(jsonb_build_object('id', c.category_id, 'name', c.name, 'status', c.status, 'merged_name', c.merged_name, 'created_at', c.created_at,
               'decided_by', c.decided_by, 'people', COALESCE(c.people, 0), 'complaint', COALESCE(c.complaint, 0), 'difficulty', COALESCE(c.difficulty, 0),
               'need', COALESCE(c.need, 0), 'praise', COALESCE(c.praise, 0), 'examples', COALESCE(to_jsonb(c.examples), '[]'::jsonb)) ORDER BY c.n) AS categories
      FROM c WHERE c.n <= 400 GROUP BY c.workspace_id
)
SELECT t.workspace_id, t.has_sheet, COALESCE(q.categories, '[]'::jsonb) AS categories
  FROM t LEFT JOIN q ON q.workspace_id = t.workspace_id
 ORDER BY t.workspace_id;
