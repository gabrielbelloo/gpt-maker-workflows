-- Encerra jobs presos (a execução morreu) que já usaram todas as tentativas. $1 máximo de tentativas.
-- Devolve a contagem e os jobs encerrados (para o registro de falhas: erros nunca são engolidos).
WITH expired AS (
  UPDATE analysis_jobs
     SET status = 'failed', last_error = left('max_attempts: ' || COALESCE(last_error, 'execução interrompida'), 300),
         locked_until = NULL, finished_at = now(), updated_at = now()
   WHERE status = 'running' AND locked_until < now() AND attempts >= $1
  RETURNING id, workspace_id, job_type, last_error
)
SELECT count(*) AS expired,
       COALESCE(json_agg(json_build_object('job_id', id, 'workspace_id', workspace_id, 'task', job_type, 'error', last_error) ORDER BY id), '[]') AS failed_jobs
FROM expired;
