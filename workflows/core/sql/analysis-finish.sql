-- Grava as chamadas ao analista e fecha cada job. Idempotente (context_id único por chamada; só fecha
-- jobs em execução). $1 chamadas (JSON, uma por tentativa); $2 desfechos (JSON: job_id, outcome
-- done|failed|retry|skipped, error, valid_context_id); $3 máximo de tentativas.
-- 'retry' (falha transitória): o job fecha como 'skipped' e um job novo entra na fila com espera
-- 5 min → 2 h, herdando as tentativas; se já houver job pendente para o assunto (mensagem nova), o novo
-- não é criado (ON CONFLICT: o pendente cobre mais). No limite de tentativas, 'retry' vira 'failed'.
-- Devolve os totais e os jobs que falharam de vez (para o registro de falhas).
WITH
r AS (
  INSERT INTO analyst_runs (workspace_id, job_id, task, prompt_version, model, analysis_workspace_id, analyst_agent_id,
                            context_id, attempt, latency_ms, success, valid, output, dropped_items, error)
  SELECT workspace_id, job_id, task, prompt_version, model, analysis_workspace_id, analyst_agent_id,
         context_id, attempt, latency_ms, success, valid, output, COALESCE(dropped_items, 0), left(error, 300)
  FROM jsonb_to_recordset($1::jsonb)
       AS x(workspace_id text, job_id bigint, task text, prompt_version text, model text, analysis_workspace_id text,
            analyst_agent_id text, context_id text, attempt integer, latency_ms integer, success boolean, valid boolean,
            output jsonb, dropped_items integer, error text)
  ON CONFLICT (workspace_id, context_id) DO NOTHING
  RETURNING id, workspace_id, context_id
),
u AS (
  UPDATE analysis_jobs AS j
     SET status = CASE
                    WHEN x.outcome IN ('done', 'skipped', 'failed') THEN x.outcome
                    WHEN x.outcome = 'retry' AND j.attempts < $3 THEN 'skipped'
                    ELSE 'failed'
                  END,
         result_run_id = COALESCE((SELECT r.id FROM r WHERE r.workspace_id = j.workspace_id AND r.context_id = x.valid_context_id),
                                  (SELECT ar.id FROM analyst_runs ar WHERE ar.workspace_id = j.workspace_id AND ar.context_id = x.valid_context_id)),
         last_error = left(CASE WHEN x.outcome = 'retry' AND j.attempts < $3 THEN 'retry: ' || COALESCE(x.error, '') ELSE x.error END, 300),
         locked_until = NULL, updated_at = now(), finished_at = now()
    FROM jsonb_to_recordset($2::jsonb) AS x(job_id bigint, outcome text, error text, valid_context_id text)
   WHERE j.id = x.job_id AND j.status = 'running'
  RETURNING j.id, j.status, x.outcome, j.workspace_id, j.job_type, j.subject_type, j.subject_id, j.covered_until, j.attempts, j.last_error
),
q AS (
  INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, attempts, last_error)
  SELECT workspace_id, job_type, subject_type, subject_id, covered_until,
         now() + LEAST(interval '5 minutes' * power(2, GREATEST(attempts - 1, 0)), interval '2 hours'), attempts, last_error
  FROM u WHERE outcome = 'retry' AND status = 'skipped'
  ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO NOTHING
  RETURNING id
)
SELECT (SELECT count(*) FROM r) AS runs,
       (SELECT count(*) FROM u WHERE status = 'done') AS done,
       (SELECT count(*) FROM u WHERE outcome = 'retry' AND status = 'skipped') AS retry,
       (SELECT count(*) FROM u WHERE status = 'failed') AS failed,
       (SELECT count(*) FROM u WHERE status = 'skipped' AND outcome <> 'retry') AS skipped,
       (SELECT COALESCE(json_agg(json_build_object('job_id', id, 'workspace_id', workspace_id, 'task', job_type, 'error', last_error) ORDER BY id), '[]')
          FROM u WHERE status = 'failed') AS failed_jobs,
       (SELECT count(*) FROM q) AS requeued;
