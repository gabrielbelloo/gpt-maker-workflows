-- Contatos a avaliar e o que está em volta deles (automação 15). $1: workspace; $2: JSON com os ids das revisões
-- decididas agora; $3: máximo de contatos por execução (o resto fica para a próxima).
-- work: sem pessoa ainda, ou com telefone, e-mail ou nome diferente da última avaliação. Contato que só existe em
-- conversa sintética (laboratório, analista) fica de fora.
WITH c AS (
    SELECT k.workspace_id, k.contact_id, k.phone_e164 AS phone, identity_phone_key(k.phone_e164) AS phone_key, identity_email_key(k.email) AS email,
           identity_name_key(k.name) AS name_key, COALESCE(k.first_seen_at, k.updated_at) AS seen_at, l.person_id, l.evaluated_key,
           md5(concat_ws('|', COALESCE(k.phone_e164, ''), COALESCE(identity_email_key(k.email), ''), COALESCE(identity_name_key(k.name), ''))) AS now_key
      FROM contacts k
      LEFT JOIN identity_links l ON l.workspace_id = k.workspace_id AND l.contact_id = k.contact_id
     WHERE k.workspace_id = $1::text
), work AS MATERIALIZED (
    SELECT c.* FROM c
     WHERE (c.person_id IS NULL OR c.evaluated_key IS DISTINCT FROM c.now_key)
       AND (EXISTS (SELECT 1 FROM chats h WHERE h.workspace_id = c.workspace_id AND h.contact_id = c.contact_id AND NOT h.is_synthetic)
            OR NOT EXISTS (SELECT 1 FROM chats h WHERE h.workspace_id = c.workspace_id AND h.contact_id = c.contact_id))
     ORDER BY c.seen_at, c.contact_id
     LIMIT $3::int
), decided AS (
    SELECT v.contact_id AS a, v.candidate_contact_id AS b FROM identity_reviews v
     WHERE v.workspace_id = $1::text AND v.id IN (SELECT e::bigint FROM jsonb_array_elements_text($2::jsonb) AS x(e))
), common AS ( -- nome comum: aparece em mais de 5 pessoas, não vira dúvida
    SELECT k.name_key FROM (SELECT DISTINCT name_key FROM work WHERE name_key IS NOT NULL) k
     WHERE (SELECT count(DISTINCT COALESCE(l.person_id::text, n.contact_id)) FROM contacts n
              LEFT JOIN identity_links l ON l.workspace_id = n.workspace_id AND l.contact_id = n.contact_id
             WHERE n.workspace_id = $1::text AND n.name IS NOT NULL AND identity_name_key(n.name) = k.name_key
               AND (l.contact_id IS NOT NULL OR n.contact_id IN (SELECT contact_id FROM work))) > 5
), near AS MATERIALIZED (
    SELECT contact_id FROM work
    UNION SELECT a FROM decided UNION SELECT b FROM decided
    UNION SELECT k.contact_id FROM work w JOIN contacts k ON k.workspace_id = $1::text AND k.phone_e164 = w.phone
    UNION SELECT k.contact_id FROM work w JOIN contacts k ON k.workspace_id = $1::text AND k.phone_e164 IS NOT NULL AND identity_phone_key(k.phone_e164) = w.phone_key
    UNION SELECT k.contact_id FROM work w JOIN contacts k ON k.workspace_id = $1::text AND k.email IS NOT NULL AND identity_email_key(k.email) = w.email
    UNION SELECT k.contact_id FROM work w JOIN contacts k ON k.workspace_id = $1::text AND k.name IS NOT NULL AND identity_name_key(k.name) = w.name_key
     WHERE w.name_key NOT IN (SELECT name_key FROM common)
), loaded AS MATERIALIZED (
    SELECT contact_id FROM near WHERE contact_id IN (SELECT contact_id FROM work)
    UNION SELECT m.contact_id FROM identity_links m
     WHERE m.workspace_id = $1::text AND m.person_id IN (SELECT l.person_id FROM identity_links l JOIN near ON near.contact_id = l.contact_id WHERE l.workspace_id = $1::text)
)
SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('contact_id', c.contact_id, 'person_id', c.person_id, 'phone', c.phone, 'phone_key', c.phone_key, 'email', c.email,
                   'name_key', CASE WHEN c.name_key IN (SELECT name_key FROM common) THEN NULL ELSE c.name_key END, 'now_key', c.now_key,
                   'work', c.contact_id IN (SELECT contact_id FROM work)) ORDER BY c.seen_at, c.contact_id)
                   FROM c JOIN loaded USING (contact_id)), '[]'::jsonb) AS contacts,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('review_id', v.id, 'a', v.contact_id, 'b', v.candidate_contact_id, 'reason', v.reason, 'status', v.status) ORDER BY v.id)
                   FROM identity_reviews v WHERE v.workspace_id = $1::text AND v.contact_id IN (SELECT contact_id FROM loaded)
                    AND v.candidate_contact_id IN (SELECT contact_id FROM loaded)), '[]'::jsonb) AS reviews,
       (SELECT count(*) FROM common) AS common_names;
