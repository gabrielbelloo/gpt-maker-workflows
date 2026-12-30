-- Aplica "NÃO CONTATAR" e "LIBERAR" da aba "Recuperação" (automação 2, D-075). $1: workspace; $2: JSON [{id (retomada), decision: block|release, by}].
-- O bloqueio vale para a pessoa em todas as conversas; liberar desfaz todos os bloqueios dela e guarda quem liberou.
-- Devolve os IDs aplicados; repetir não muda nada.
WITH d AS (
    SELECT r.workspace_id, r.id, x.decision, left(btrim(x.by), 100) AS who, o.chat_id, p.person_key
      FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, decision text, by text)
      JOIN recovery_attempts r ON r.workspace_id = $1::text AND r.id = x.id
      JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id
      JOIN chat_people p ON p.workspace_id = o.workspace_id AND p.chat_id = o.chat_id
     WHERE x.decision IN ('block', 'release') AND COALESCE(btrim(x.by), '') <> ''
), one AS (
    -- Duas linhas da mesma pessoa com decisões diferentes: vale o bloqueio.
    SELECT DISTINCT ON (person_key) * FROM d ORDER BY person_key, decision = 'block' DESC, id
), b AS (
    INSERT INTO contact_opt_outs (workspace_id, chat_id, source, created_by) SELECT workspace_id, chat_id, 'human', who FROM one WHERE decision = 'block'
    ON CONFLICT (workspace_id, chat_id) WHERE revoked_at IS NULL DO NOTHING
    RETURNING 1
), v AS (
    UPDATE contact_opt_outs t SET revoked_by = one.who, revoked_at = now()
      FROM one, chat_people q
     WHERE one.decision = 'release' AND q.workspace_id = one.workspace_id AND q.person_key = one.person_key
       AND t.workspace_id = q.workspace_id AND t.chat_id = q.chat_id AND t.revoked_at IS NULL
    RETURNING 1
)
SELECT $1::text AS workspace_id, COALESCE((SELECT jsonb_agg(d.id::text ORDER BY d.id) FROM d JOIN one ON one.person_key = d.person_key AND one.decision = d.decision), '[]'::jsonb) AS applied,
       (SELECT count(*) FROM b) AS blocked, (SELECT count(*) FROM v) AS released;
