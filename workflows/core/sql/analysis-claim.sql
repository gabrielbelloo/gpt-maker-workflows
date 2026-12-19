-- Reivindica jobs vencidos de clientes ativos. $1 tamanho do lote; $2 máximo de tentativas;
-- $3 máximo de análises simultâneas no total (teto global: execuções sobrepostas somam no máximo $3).
-- SKIP LOCKED: duas execuções nunca pegam o mesmo job. A trava consultiva serializa as reivindicações
-- simultâneas para o teto valer (a outra não pega nada naquele minuto). Job preso (execução morreu)
-- volta depois da trava de 15 min; os que esgotaram as tentativas são encerrados por analysis-expire.sql.
WITH lk AS (SELECT pg_try_advisory_xact_lock(hashtext('gptm_analysis_claim')) AS ok),
running AS (SELECT count(*) AS n FROM analysis_jobs WHERE status = 'running' AND locked_until >= now())
UPDATE analysis_jobs AS j
   SET status = 'running', attempts = j.attempts + 1, locked_until = now() + interval '15 minutes', updated_at = now()
 WHERE j.id IN (
   SELECT a.id FROM analysis_jobs a
     JOIN tenants t ON t.workspace_id = a.workspace_id AND t.status = 'active'
    WHERE (SELECT ok FROM lk)
      AND ((a.status = 'pending' AND a.due_at <= now())
           OR (a.status = 'running' AND a.locked_until < now() AND a.attempts < $2))
    ORDER BY a.due_at, a.id
    LIMIT LEAST($1, GREATEST(0, $3 - (SELECT n FROM running)))
    FOR UPDATE OF a SKIP LOCKED)
RETURNING j.id AS job_id, j.workspace_id, j.job_type, j.subject_type, j.subject_id, j.attempts;
