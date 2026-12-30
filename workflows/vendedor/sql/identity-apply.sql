-- Grava o plano de src/identity.js (automação 15) numa transação. $1: workspace; $2: JSON do plano:
-- links [{contact_id, person, method, by, review_a, review_b}] ("person": uuid existente ou "new:n" para pessoa nova),
-- evaluated [{contact_id, key}], reviews [{a, b, reason, status, by, note}].
-- Repetir o mesmo plano não muda vínculo nem duplica par. Toda troca de pessoa vai para identity_link_changes.
WITH l AS (
    SELECT * FROM jsonb_to_recordset($2::jsonb->'links') AS x(contact_id text, person text, method text, "by" text, review_a text, review_b text)
), fresh AS MATERIALIZED (
    SELECT ref, gen_random_uuid() AS person_id FROM (SELECT DISTINCT person AS ref FROM l WHERE person LIKE 'new:%') d
), target AS MATERIALIZED (
    SELECT l.contact_id, COALESCE(f.person_id, CASE WHEN l.person NOT LIKE 'new:%' THEN l.person::uuid END) AS person_id, l.method, l."by", l.review_a, l.review_b,
           o.person_id AS person_before
      FROM l LEFT JOIN fresh f ON f.ref = l.person
      LEFT JOIN identity_links o ON o.workspace_id = $1::text AND o.contact_id = l.contact_id
), ev AS (
    SELECT * FROM jsonb_to_recordset($2::jsonb->'evaluated') AS x(contact_id text, key text)
), up AS (
    INSERT INTO identity_links AS t (workspace_id, contact_id, person_id, method, linked_by, evaluated_key)
    SELECT $1::text, g.contact_id, g.person_id, g.method, g."by", ev.key FROM target g LEFT JOIN ev USING (contact_id)
    ON CONFLICT (workspace_id, contact_id) DO UPDATE
       SET person_id = EXCLUDED.person_id, method = EXCLUDED.method, linked_by = EXCLUDED.linked_by, linked_at = now(),
           evaluated_key = COALESCE(EXCLUDED.evaluated_key, t.evaluated_key)
    RETURNING 1
), seen AS (
    UPDATE identity_links t SET evaluated_key = ev.key FROM ev
     WHERE t.workspace_id = $1::text AND t.contact_id = ev.contact_id AND t.evaluated_key IS DISTINCT FROM ev.key
       AND ev.contact_id NOT IN (SELECT contact_id FROM target)
    RETURNING 1
), rv AS (
    INSERT INTO identity_reviews AS t (workspace_id, contact_id, candidate_contact_id, reason, status, decided_by, decided_at, note)
    SELECT $1::text, x.a, x.b, x.reason, x.status, x."by", CASE WHEN x."by" IS NOT NULL THEN now() END, NULLIF(x.note, '')
      FROM jsonb_to_recordset($2::jsonb->'reviews') AS x(a text, b text, reason text, status text, "by" text, note text)
    ON CONFLICT (workspace_id, LEAST(contact_id, candidate_contact_id), GREATEST(contact_id, candidate_contact_id)) DO UPDATE
       SET reason = EXCLUDED.reason, status = EXCLUDED.status, decided_by = EXCLUDED.decided_by, decided_at = EXCLUDED.decided_at, note = EXCLUDED.note, updated_at = now()
     WHERE (t.reason, t.status, t.decided_by, t.note) IS DISTINCT FROM (EXCLUDED.reason, EXCLUDED.status, EXCLUDED.decided_by, EXCLUDED.note)
    RETURNING t.id, t.contact_id, t.candidate_contact_id
), ch AS (
    INSERT INTO identity_link_changes (workspace_id, contact_id, person_before, person_after, method, changed_by, review_id)
    SELECT $1::text, g.contact_id, g.person_before, g.person_id, g.method, g."by",
           (SELECT id FROM rv WHERE (rv.contact_id, rv.candidate_contact_id) IN ((g.review_a, g.review_b), (g.review_b, g.review_a)))
      FROM target g WHERE g.person_before IS DISTINCT FROM g.person_id
    RETURNING 1
)
SELECT (SELECT count(*) FROM ch) AS links_changed, (SELECT count(*) FROM rv) AS reviews_changed, (SELECT count(*) FROM seen) + (SELECT count(*) FROM up) AS links_written;
