-- Rascunhos que a IA já terminou (ou desistiu de escrever) e ainda não foram avaliados (automação 2, D-075).
-- $1: só este workspace, ou vazio/NULL para todos os clientes ativos; $2: máximo por rodada.
-- Falha transitória: a fila fecha a análise como 'skipped' e cria outra para a mesma conversa; vale sempre a mais nova.
-- messages: as últimas 200 da conversa depois da última oportunidade fechada, para conferir o rascunho e procurar pedido de não contato.
-- revoked: mensagens que uma pessoa já liberou (não valem de novo como pedido).
SELECT r.id AS attempt_id, r.workspace_id, j.status AS job_status, n.output, c.config->'rules' AS rules, c.config->'shadow_mode' AS shadow_mode, o.chat_id, h.chat_type,
       (SELECT jsonb_agg(jsonb_build_object('id', m.message_id, 'role', m.role, 'text', m.text) ORDER BY m.sent_at, m.sequence NULLS LAST, m.message_id)
          FROM (SELECT mm.* FROM messages mm WHERE mm.workspace_id = o.workspace_id AND mm.chat_id = o.chat_id AND mm.text IS NOT NULL
                   AND mm.sent_at > COALESCE((SELECT max(p.closed_at) FROM opportunities p WHERE p.workspace_id = o.workspace_id AND p.chat_id = o.chat_id), '-infinity')
                 ORDER BY mm.sent_at DESC, mm.sequence DESC NULLS LAST LIMIT 200) m) AS messages,
       (SELECT jsonb_object_agg(f.field, f.value) FROM commercial_fields f WHERE f.workspace_id = o.workspace_id AND f.opportunity_id = o.id AND f.value IS NOT NULL) AS record,
       (SELECT jsonb_agg(x.evidence_message_id) FROM contact_opt_outs x
         WHERE x.workspace_id = o.workspace_id AND x.chat_id = o.chat_id AND x.revoked_at IS NOT NULL AND x.evidence_message_id IS NOT NULL) AS revoked
  FROM recovery_attempts r
  JOIN tenants t ON t.workspace_id = r.workspace_id AND t.status = 'active'
  JOIN tenant_configs c ON c.workspace_id = r.workspace_id AND c.active
  JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id
  JOIN chats h ON h.workspace_id = o.workspace_id AND h.chat_id = o.chat_id
  LEFT JOIN LATERAL (SELECT z.id, z.status, z.result_run_id FROM analysis_jobs z WHERE z.workspace_id = r.workspace_id AND z.job_type = 'recovery_draft'
                        AND z.subject_type = 'chat' AND z.subject_id = o.chat_id AND z.id >= r.job_id ORDER BY z.id DESC LIMIT 1) j ON true
  LEFT JOIN analyst_runs n ON n.workspace_id = r.workspace_id AND n.id = j.result_run_id
 WHERE r.status = 'drafting' AND (j.id IS NULL OR j.status IN ('done', 'failed', 'skipped')) AND (NULLIF($1::text, '') IS NULL OR r.workspace_id = $1::text)
 ORDER BY r.id
 LIMIT $2::int;
