-- Avança as marcas d'água dos recursos lidos sem erro. Nunca retrocede nem passa de agora.
-- $1 workspace_id; $2 JSON: [{resource, last_seen_at}].
INSERT INTO sync_watermarks AS t (workspace_id, resource, last_seen_at, last_run_at)
-- LEAST ignora NULL: sem leitura (NULL) a marca não pode virar "agora".
SELECT $1, x.resource, CASE WHEN x.last_seen_at IS NULL THEN NULL ELSE LEAST(x.last_seen_at, now()) END, now()
FROM jsonb_to_recordset($2::jsonb) AS x(resource text, last_seen_at timestamptz)
ON CONFLICT (workspace_id, resource) DO UPDATE
  SET last_seen_at = GREATEST(t.last_seen_at, EXCLUDED.last_seen_at), last_run_at = EXCLUDED.last_run_at
RETURNING resource, last_seen_at;
