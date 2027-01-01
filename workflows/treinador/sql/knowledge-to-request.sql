-- Textos prontos que ainda não viraram pedido de aprovação (automação 9, D-083): a sugestão mais nova de cada grupo aberto. $1: só este workspace, ou vazio/NULL.
SELECT k.workspace_id, k.id AS suggestion_id, g.agent_id, g.label, k.draft_text
  FROM question_groups g
  JOIN tenants t ON t.workspace_id = g.workspace_id AND t.status = 'active'
  JOIN LATERAL (SELECT * FROM knowledge_suggestions x WHERE x.workspace_id = g.workspace_id AND x.group_id = g.id ORDER BY x.id DESC LIMIT 1) k ON k.creates_training AND k.action_id IS NULL
 WHERE g.status = 'open' AND (NULLIF($1::text, '') IS NULL OR g.workspace_id = $1::text)
   AND (g.reopened_at IS NULL OR k.created_at > g.reopened_at)
 ORDER BY k.id
 LIMIT 100;
