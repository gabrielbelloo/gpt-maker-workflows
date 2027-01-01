-- Guarda o que foi lido de uma fonte (automação 9, D-083). $1: workspace; $2: JSON {origin, read_at, removed, listed, read, texts}
--   listed: o que a fonte tem hoje; read: o que foi lido agora (página que falhou está em listed e não em read: fica o texto anterior);
--   texts: [{ref, kind, title, body}]. Numa transação só. Repetir não muda nada.
WITH p AS MATERIALIZED (
    SELECT $1::text AS workspace_id, x.* FROM jsonb_to_record($2::jsonb) AS x(origin text, read_at timestamptz, removed boolean, listed jsonb, read jsonb, texts jsonb)
), t AS MATERIALIZED (
    SELECT DISTINCT ON (y.ref) p.workspace_id, p.origin, y.* FROM p, jsonb_to_recordset(p.texts) AS y(ref text, kind text, title text, body text) ORDER BY y.ref
), src AS (
    INSERT INTO knowledge_sources AS s (workspace_id, origin, checked_at, texts, removed)
    SELECT p.workspace_id, p.origin, p.read_at, (SELECT count(*) FROM t), COALESCE(p.removed, false) FROM p
    ON CONFLICT (workspace_id, origin) DO UPDATE SET checked_at = EXCLUDED.checked_at, texts = EXCLUDED.texts, removed = EXCLUDED.removed
    RETURNING 1
), gone AS (
    DELETE FROM knowledge_texts k USING p
     WHERE k.workspace_id = p.workspace_id AND k.origin = p.origin AND NOT EXISTS (SELECT 1 FROM t WHERE t.ref = k.ref)
       AND (p.read ? regexp_replace(k.ref, '#\d+$', '') OR NOT p.listed ? regexp_replace(k.ref, '#\d+$', ''))
    RETURNING 1
), saved AS (
    INSERT INTO knowledge_texts AS k (workspace_id, origin, ref, kind, title, body) SELECT workspace_id, origin, ref, kind, title, body FROM t
    ON CONFLICT (workspace_id, origin, ref) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, body = EXCLUDED.body
     WHERE (k.kind, k.title, k.body) IS DISTINCT FROM (EXCLUDED.kind, EXCLUDED.title, EXCLUDED.body)
    RETURNING 1
)
SELECT (SELECT count(*) FROM src) AS sources, (SELECT count(*) FROM saved) AS changed, (SELECT count(*) FROM gone) AS gone;
