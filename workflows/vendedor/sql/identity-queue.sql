-- Aba "Identidade" por cliente ativo (automação 15, D-072). $1: só este workspace, ou vazio/NULL para todos.
-- reviews: dúvidas que ainda fazem sentido e vínculos ou decisões dos últimos 30 dias (depois a linha sai da
-- planilha; o vínculo continua). Dúvida entre contatos já unidos, ou entre pessoas que alguém já disse serem
-- diferentes, não aparece. Até 500 por cliente, as dúvidas primeiro. Do telefone, só o final.
WITH r AS (
    SELECT v.*, la.person_id AS person_a, lb.person_id AS person_b
      FROM identity_reviews v
      JOIN identity_links la ON la.workspace_id = v.workspace_id AND la.contact_id = v.contact_id
      JOIN identity_links lb ON lb.workspace_id = v.workspace_id AND lb.contact_id = v.candidate_contact_id
     WHERE (NULLIF($1::text, '') IS NULL OR v.workspace_id = $1::text)
       AND (v.status = 'pending' OR v.updated_at > now() - interval '30 days')
), shown AS (
    SELECT r.*, row_number() OVER (PARTITION BY r.workspace_id ORDER BY r.status = 'pending' DESC, r.id DESC) AS n
      FROM r
     WHERE r.status <> 'pending'
        OR (r.person_a <> r.person_b AND NOT EXISTS (
              SELECT 1 FROM identity_reviews d
                JOIN identity_links da ON da.workspace_id = d.workspace_id AND da.contact_id = d.contact_id
                JOIN identity_links dc ON dc.workspace_id = d.workspace_id AND dc.contact_id = d.candidate_contact_id
               WHERE d.workspace_id = r.workspace_id AND d.status = 'different'
                 AND ((da.person_id = r.person_a AND dc.person_id = r.person_b) OR (da.person_id = r.person_b AND dc.person_id = r.person_a))))
), who AS (
    SELECT k.workspace_id, k.contact_id,
           jsonb_build_object('name', k.name, 'tail', right(k.phone_e164, 4),
               'channels', (SELECT jsonb_agg(DISTINCT h.chat_type) FROM chats h WHERE h.workspace_id = k.workspace_id AND h.contact_id = k.contact_id AND h.chat_type IS NOT NULL)) AS info
      FROM contacts k
     WHERE (k.workspace_id, k.contact_id) IN (SELECT workspace_id, contact_id FROM shown WHERE n <= 500 UNION SELECT workspace_id, candidate_contact_id FROM shown WHERE n <= 500)
), q AS (
    SELECT s.workspace_id, jsonb_agg(jsonb_build_object('review_id', s.id, 'reason', s.reason, 'status', s.status, 'linked', s.person_a = s.person_b,
               'decided_by', s.decided_by, 'created_at', s.created_at, 'a', a.info, 'b', b.info) ORDER BY s.id) AS reviews
      FROM shown s
      JOIN who a ON a.workspace_id = s.workspace_id AND a.contact_id = s.contact_id
      JOIN who b ON b.workspace_id = s.workspace_id AND b.contact_id = s.candidate_contact_id
     WHERE s.n <= 500
     GROUP BY s.workspace_id
)
SELECT t.workspace_id, COALESCE(g.config->'sheets'->>'spreadsheet_id', '') <> '' AS has_sheet, COALESCE(q.reviews, '[]'::jsonb) AS reviews
  FROM tenants t
  JOIN tenant_configs g ON g.workspace_id = t.workspace_id AND g.active
  LEFT JOIN q ON q.workspace_id = t.workspace_id
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text)
 ORDER BY t.workspace_id;
