-- Grava uma verificação de um agente numa transação só (automação 24, D-082). $1: workspace; $2: JSON
--   regras: {agent_id, source: 'rule', read_at, snapshot: {items, coverage, removed}, findings}
--   IA:     {agent_id, source: 'ai', read_at, job_id, run_id, fresh, findings}
--   findings: [{fingerprint, kind, priority, finding, recommendation, evidence}]
-- A lista mostra o que a última verificação encontrou: o que não aparece mais vira 'gone'; o que volta, 'open'. A descartada continua
-- descartada. A aplicada só volta se a leitura foi depois da marcação. Repetir a gravação não muda nada.
WITH p AS MATERIALIZED (
    SELECT $1::text AS workspace_id, x.*, COALESCE((x.snapshot->>'removed')::boolean, false) AS removed
      FROM jsonb_to_record($2::jsonb) AS x(agent_id text, source text, read_at timestamptz, job_id bigint, run_id bigint, fresh boolean, snapshot jsonb, findings jsonb)
     WHERE x.source IN ('rule', 'ai')
), old AS MATERIALIZED (
    SELECT s.content_hash, s.changed_at FROM agent_snapshots s JOIN p ON p.workspace_id = s.workspace_id AND p.agent_id = s.agent_id
), snap AS (
    INSERT INTO agent_snapshots AS s (workspace_id, agent_id, items, content_hash, coverage, removed)
    SELECT p.workspace_id, p.agent_id, p.snapshot->'items', md5((p.snapshot->'items')::text), p.snapshot->'coverage', p.removed FROM p WHERE p.source = 'rule'
    ON CONFLICT (workspace_id, agent_id) DO UPDATE
       SET items = EXCLUDED.items, content_hash = EXCLUDED.content_hash, coverage = EXCLUDED.coverage, removed = EXCLUDED.removed, checked_at = now(),
           changed_at = CASE WHEN s.content_hash = EXCLUDED.content_hash THEN s.changed_at ELSE now() END
    RETURNING s.workspace_id
), job AS (
    UPDATE analysis_jobs j SET consumed_at = now()
      FROM p WHERE p.source = 'ai' AND j.workspace_id = p.workspace_id AND j.id = p.job_id AND j.job_type = 'agent_audit' AND j.subject_type = 'agent'
               AND j.subject_id = p.agent_id AND j.status = 'done' AND j.consumed_at IS NULL
    RETURNING j.id
), go AS MATERIALIZED ( -- quem grava as recomendações: a leitura da API, ou a análise que acabou de ser consumida e ainda vale
    SELECT p.* FROM p WHERE p.source = 'rule' OR (p.fresh AND EXISTS (SELECT 1 FROM job))
), f AS MATERIALIZED (
    SELECT DISTINCT ON (x.fingerprint) go.workspace_id, go.agent_id, go.source, go.run_id, go.read_at, x.*
      FROM go, jsonb_to_recordset(CASE WHEN go.removed THEN '[]'::jsonb ELSE go.findings END) AS x(fingerprint text, kind text, priority text, finding text, recommendation text, evidence jsonb)
     ORDER BY x.fingerprint
), k AS MATERIALIZED (
    SELECT r.id, r.source, r.fingerprint, r.status, r.decided_at FROM audit_recommendations r JOIN go ON go.workspace_id = r.workspace_id AND go.agent_id = r.agent_id
), u AS (
    UPDATE audit_recommendations r
       SET kind = f.kind, priority = f.priority, finding = f.finding, recommendation = f.recommendation, evidence = f.evidence, analyst_run_id = f.run_id, last_seen_at = now(), updated_at = now(),
           status = CASE WHEN b.back THEN 'open' ELSE r.status END, reopened_at = CASE WHEN b.back THEN now() ELSE r.reopened_at END, closed_at = NULL
      FROM f JOIN k ON k.fingerprint = f.fingerprint
     CROSS JOIN LATERAL (SELECT k.status = 'gone' OR (k.status = 'applied' AND k.decided_at < f.read_at) AS back) b
     WHERE r.workspace_id = f.workspace_id AND r.id = k.id
    RETURNING r.id, b.back
), n AS (
    INSERT INTO audit_recommendations (workspace_id, agent_id, source, fingerprint, kind, priority, finding, recommendation, evidence, analyst_run_id)
    SELECT f.workspace_id, f.agent_id, f.source, f.fingerprint, f.kind, f.priority, f.finding, f.recommendation, f.evidence, f.run_id
      FROM f WHERE NOT EXISTS (SELECT 1 FROM k WHERE k.fingerprint = f.fingerprint)
    ON CONFLICT (workspace_id, agent_id, fingerprint) DO NOTHING
    RETURNING id
), g AS (
    UPDATE audit_recommendations r SET status = 'gone', closed_at = now(), updated_at = now()
      FROM go WHERE r.workspace_id = go.workspace_id AND r.agent_id = go.agent_id AND (r.source = go.source OR go.removed) AND r.status IN ('open', 'applied')
       AND NOT EXISTS (SELECT 1 FROM f WHERE f.fingerprint = r.fingerprint)
    RETURNING r.id
), same AS ( -- marcada como aplicada, mas nenhum texto do agente mudou desde antes da marcação. Com fontes que não lemos, a correção pode estar nelas.
    UPDATE audit_recommendations r SET status = 'open', reopened_at = now(), updated_at = now()
      FROM go, old
     WHERE go.source = 'rule' AND NOT go.removed AND COALESCE((go.snapshot->'coverage'->>'unread')::int, 0) = 0
       AND old.content_hash = md5((go.snapshot->'items')::text) AND r.workspace_id = go.workspace_id AND r.agent_id = go.agent_id
       AND r.source = 'ai' AND r.status = 'applied' AND r.decided_at > old.changed_at AND r.decided_at < go.read_at
    RETURNING r.id
)
SELECT (SELECT count(*) FROM snap) AS checked, (SELECT count(*) FROM job) AS consumed, (SELECT count(*) FROM n) AS opened,
       (SELECT count(*) FROM u WHERE back) + (SELECT count(*) FROM same) AS reopened, (SELECT count(*) FROM g) AS gone;
