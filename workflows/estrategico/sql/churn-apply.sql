-- Grava o risco de churn de um cliente: abre, atualiza e vence casos, com histórico, na mesma transação (automação 21, D-080).
-- $1: workspace; $2: JSON de churnRisks [{chat_id, severity, signals, topic, justification, evidence, run_id, signal_at}]. Repetir não muda nada.
-- Um caso ativo por pessoa. O risco de um caso só sobe sozinho; baixar ou encerrar é de uma pessoa, menos o que fica sem sinal novo:
-- risco médio aberto há 30 dias sem sinal, ou qualquer um há 90, vence.
WITH x AS MATERIALIZED (
    SELECT DISTINCT ON (w.person_key) w.person_key, r.chat_id, r.severity, ARRAY(SELECT jsonb_array_elements_text(r.signals)) AS signals, r.topic, r.justification, r.evidence, r.run_id, r.signal_at
      FROM jsonb_to_recordset($2::jsonb) AS r(chat_id text, severity text, signals jsonb, topic text, justification text, evidence jsonb, run_id bigint, signal_at timestamptz)
      JOIN chat_people w ON w.workspace_id = $1::text AND w.chat_id = r.chat_id
     ORDER BY w.person_key, r.severity = 'high' DESC, r.signal_at DESC
), k AS MATERIALIZED (
    SELECT c.id, c.status, c.severity, c.decided_at, w.person_key
      FROM cases c JOIN chat_people w ON w.workspace_id = c.workspace_id AND w.chat_id = c.chat_id
     WHERE c.workspace_id = $1::text AND c.case_type = 'churn'
), a AS MATERIALIZED (
    SELECT DISTINCT ON (k.person_key) k.id, k.person_key, k.severity FROM k WHERE k.status IN ('open', 'in_progress') ORDER BY k.person_key, k.severity = 'high' DESC, k.id
), u AS (
    UPDATE cases c SET severity = x.severity, signals = x.signals, topic = x.topic, justification = x.justification, evidence = x.evidence, analyst_run_id = x.run_id,
           last_signal_at = x.signal_at, purged_at = NULL, updated_at = now()
      FROM x JOIN a ON a.person_key = x.person_key
     WHERE c.workspace_id = $1::text AND c.id = a.id AND c.status IN ('open', 'in_progress') AND (x.severity = 'high' OR c.severity = 'medium')
       AND (c.severity, c.signals, c.topic, c.justification, c.evidence, c.last_signal_at) IS DISTINCT FROM (x.severity, x.signals, x.topic, x.justification, x.evidence, x.signal_at)
    RETURNING c.workspace_id, c.id, c.status, c.severity, c.severity <> a.severity AS raised
), n AS (
    INSERT INTO cases (workspace_id, case_type, chat_id, severity, signals, topic, justification, evidence, analyst_run_id, last_signal_at)
    SELECT $1::text, 'churn', x.chat_id, x.severity, x.signals, x.topic, x.justification, x.evidence, x.run_id, x.signal_at
      FROM x -- decidido por uma pessoa enquanto a avaliação rodava: os sinais de antes não reabrem
     WHERE NOT EXISTS (SELECT 1 FROM k WHERE k.person_key = x.person_key AND (k.status IN ('open', 'in_progress') OR k.decided_at >= x.signal_at))
    ON CONFLICT (workspace_id, chat_id) WHERE case_type = 'churn' AND status IN ('open', 'in_progress') DO NOTHING
    RETURNING workspace_id, id, status, severity
), e AS (
    UPDATE cases c SET status = 'expired', decided_by = 'auto', decided_at = now(), updated_at = now()
     WHERE c.workspace_id = $1::text AND c.case_type = 'churn'
       AND ((c.status = 'open' AND c.severity = 'medium' AND GREATEST(c.last_signal_at, c.decided_at) < now() - interval '30 days')
         OR (c.status IN ('open', 'in_progress') AND GREATEST(c.last_signal_at, c.decided_at) < now() - interval '90 days'))
       AND NOT EXISTS (SELECT 1 FROM x JOIN a ON a.person_key = x.person_key WHERE a.id = c.id)
    RETURNING c.workspace_id, c.id, c.status, c.severity
), h AS (
    INSERT INTO case_changes (workspace_id, case_id, status, severity, changed_by)
    SELECT workspace_id, id, status, severity, 'ai' FROM n
    UNION ALL SELECT workspace_id, id, status, severity, 'ai' FROM u WHERE raised
    UNION ALL SELECT workspace_id, id, status, severity, 'auto' FROM e
    RETURNING 1
)
SELECT (SELECT count(*) FROM n) AS opened, (SELECT count(*) FROM u) AS updated, (SELECT count(*) FROM u WHERE raised) AS raised, (SELECT count(*) FROM e) AS expired, (SELECT count(*) FROM h) AS changes;
