-- Para cada job reivindicado: configuração do analista e da tarefa, e as últimas mensagens do assunto.
-- $1 jobs (JSON: job_id, workspace_id, job_type, subject_type, subject_id); $2 máximo de mensagens por assunto.
-- Atendimento: mensagens do chat entre o início e o fim do atendimento (com 1 min de folga).
-- Tarefas comerciais (intent, crm_extract, recovery_draft): só mensagens depois da última oportunidade fechada do chat; a compra
-- já marcada como ganha ou perdida não volta a parecer uma intenção de agora (D-073).
-- Voz do cliente (voc, D-079): só o que chegou depois da última análise pronta da conversa, com os 3 dias anteriores de contexto.
-- Churn (D-080): os 30 dias até agora, inteiros: a análise mais nova vale no lugar das anteriores.
-- Agente (agent_audit, D-082): não há conversa; cada texto da última verificação do agente entra como uma mensagem, sem data e na
-- ordem gravada (se não couber tudo, saem os primeiros, que são os treinamentos).
-- Fábrica de conhecimento (D-083): knowledge_cluster lê as perguntas sem grupo do agente; knowledge_draft, o que as funções da migração 0019
-- escolhem para o grupo (trechos das fontes como 'system', perguntas como 'user', por último).
-- Sem configuração ativa: colunas nulas e task_enabled/analysis_allowed falsos (o job não chama o analista).
SELECT x.job_id,
       c.config->'analysis'->>'workspace_id' AS analysis_workspace_id,
       c.config->'analysis'->>'agent_id' AS analyst_agent_id,
       c.config->'analysis'->>'model' AS model,
       c.config->'analysis'->'tasks'->x.job_type->>'prompt_version' AS prompt_version,
       -- Tarefa ainda configurada e ligada (pode ter sido desligada depois de agendada).
       COALESCE(jsonb_typeof(c.config->'analysis'->'tasks'->x.job_type) = 'object'
                AND COALESCE(c.config->'analysis'->'tasks'->x.job_type->>'enabled', 'true') <> 'false', false) AS task_enabled,
       -- Transcrição só vai para o próprio workspace ou para um workspace de análise do projeto (D-039).
       COALESCE(c.config->'analysis'->>'workspace_id' = x.workspace_id
        OR EXISTS (SELECT 1 FROM tenants h WHERE h.workspace_id = c.config->'analysis'->>'workspace_id'
                     AND h.analysis_host AND h.status = 'active'), false) AS analysis_allowed,
       COALESCE(CASE WHEN x.job_type = 'knowledge_cluster' THEN (
         SELECT jsonb_agg(jsonb_build_object('id', b.question_id::text, 'role', 'user', 'type', 'TEXT', 'text', b.question, 'sent_at', NULL) ORDER BY b.question_id)
           FROM analysis_jobs d, knowledge_batch(d.workspace_id, d.subject_id, d.covered_until) b
          WHERE d.workspace_id = x.workspace_id AND d.id = x.job_id)
       WHEN x.subject_type = 'question_group' THEN (
         SELECT jsonb_agg(jsonb_build_object('id', k.id, 'role', k.role, 'type', k.kind, 'text', k.body, 'sent_at', NULL) ORDER BY k.n)
           FROM knowledge_context(x.workspace_id, x.subject_id::bigint) k)
       WHEN x.subject_type = 'agent' THEN (
         SELECT jsonb_agg(jsonb_build_object('id', e.item->>'id', 'role', 'user', 'type', e.item->>'type', 'text', e.item->>'text', 'sent_at', NULL) ORDER BY e.n)
           FROM agent_snapshots s, jsonb_array_elements(s.items) WITH ORDINALITY AS e(item, n)
          WHERE s.workspace_id = x.workspace_id AND s.agent_id = x.subject_id)
       ELSE (
         SELECT jsonb_agg(jsonb_build_object('id', m.message_id, 'role', m.role, 'type', m.message_type, 'text', m.text,
                                             'sent_at', m.sent_at) ORDER BY m.sent_at, m.sequence NULLS LAST, m.message_id)
         FROM (SELECT mm.* FROM messages mm
                WHERE mm.workspace_id = x.workspace_id
                  AND mm.chat_id = CASE WHEN x.subject_type = 'chat' THEN x.subject_id ELSE i.chat_id END
                  AND (x.subject_type = 'chat' OR i.start_at IS NULL OR mm.sent_at >= i.start_at - interval '1 minute')
                  AND (x.subject_type = 'chat' OR i.resolved_at IS NULL OR mm.sent_at <= i.resolved_at + interval '1 minute')
                  AND (x.subject_type <> 'chat' OR x.job_type NOT IN ('intent', 'crm_extract', 'recovery_draft')
                       OR mm.sent_at > COALESCE((SELECT max(o.closed_at) FROM opportunities o
                                                  WHERE o.workspace_id = x.workspace_id AND o.chat_id = x.subject_id), '-infinity'))
                  AND (x.job_type <> 'voc' OR mm.sent_at > COALESCE((SELECT max(d.covered_until) FROM analysis_jobs d
                                                  WHERE d.workspace_id = x.workspace_id AND d.job_type = x.job_type AND d.subject_type = x.subject_type
                                                    AND d.subject_id = x.subject_id AND d.status = 'done') - interval '3 days', '-infinity'))
                  AND (x.job_type <> 'churn' OR mm.sent_at > now() - interval '30 days')
                ORDER BY mm.sent_at DESC, mm.sequence DESC NULLS LAST
                LIMIT $2) m) END, '[]'::jsonb) AS messages,
       -- Regras do cliente para a tarefa; ao modelo só vão os campos que o prompt pede (x-context do schema).
       -- crm_extract e recovery_draft herdam os campos de rules.intent (os produtos são os mesmos).
       CASE WHEN x.job_type IN ('crm_extract', 'recovery_draft') THEN COALESCE(c.config->'rules'->'intent', '{}') || COALESCE(c.config->'rules'->x.job_type, '{}')
            ELSE c.config->'rules'->x.job_type END AS task_rules,
       -- Registro comercial atual (D-074): com ele, a IA repete o texto do que não mudou em vez de reescrever.
       -- Atendimento encerrado (D-076): os da mesma pessoa nos 7 dias anteriores, para a IA dizer se o assunto se repetiu.
       CASE WHEN x.job_type IN ('crm_extract', 'recovery_draft') THEN (
         SELECT jsonb_object_agg(f.field, f.value) FROM commercial_fields f
           JOIN opportunities o ON o.workspace_id = f.workspace_id AND o.id = f.opportunity_id
          WHERE o.workspace_id = x.workspace_id AND o.chat_id = x.subject_id AND o.status = 'open' AND f.value IS NOT NULL)
       WHEN x.job_type = 'unresolved' AND x.subject_type = 'interaction' THEN (
         SELECT jsonb_build_object('previous_services', COALESCE(jsonb_agg(jsonb_build_object('id', p.interaction_id, 'date', to_char(p.resolved_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'),
                                                                         'subject', p.subject, 'outcome', p.outcome) ORDER BY p.resolved_at DESC), '[]'::jsonb))
           FROM (SELECT v.interaction_id, v.resolved_at, r.output->>'subject' AS subject, r.output->>'outcome' AS outcome
                   FROM chat_people me JOIN chat_people them ON them.workspace_id = me.workspace_id AND them.person_key = me.person_key
                   JOIN interactions v ON v.workspace_id = them.workspace_id AND v.chat_id = them.chat_id AND v.interaction_id <> i.interaction_id AND v.status = 'RESOLVED'
                    AND v.resolved_at < i.resolved_at AND v.resolved_at >= COALESCE(i.start_at, i.resolved_at) - interval '7 days'
                   JOIN analysis_jobs k ON k.workspace_id = v.workspace_id AND k.job_type = 'unresolved' AND k.subject_type = 'interaction' AND k.subject_id = v.interaction_id AND k.status = 'done'
                   JOIN analyst_runs r ON r.workspace_id = k.workspace_id AND r.id = k.result_run_id AND r.output->>'outcome' <> 'no_request'
                  WHERE me.workspace_id = i.workspace_id AND me.chat_id = i.chat_id
                  ORDER BY v.resolved_at DESC LIMIT 10) p)
       -- Voz do cliente (D-079): as categorias aprovadas e as que esperam aprovação, para a IA reaproveitar o nome em vez de criar outro.
       WHEN x.job_type = 'voc' THEN (
         SELECT jsonb_build_object('categories', COALESCE(jsonb_agg(k.name ORDER BY k.name) FILTER (WHERE k.status = 'approved'), '[]'::jsonb),
                                   'suggested', COALESCE(jsonb_agg(k.name ORDER BY k.name) FILTER (WHERE k.status = 'suggested'), '[]'::jsonb))
           FROM (SELECT v.name, v.status, row_number() OVER (PARTITION BY v.status ORDER BY u.said DESC NULLS LAST, v.category_id) AS n
                   FROM voc_categories v
                   LEFT JOIN (SELECT i.category_id, count(*) AS said FROM voc_items i WHERE i.workspace_id = x.workspace_id GROUP BY i.category_id) u ON u.category_id = v.category_id
                  WHERE v.workspace_id = x.workspace_id AND v.status IN ('approved', 'suggested')) k
          WHERE k.n <= CASE k.status WHEN 'approved' THEN 80 ELSE 30 END)
       -- Perguntas sem resposta (D-083): os grupos que o agente já tem.
       WHEN x.job_type = 'knowledge_cluster' THEN (
         SELECT knowledge_groups(d.workspace_id, d.subject_id, d.covered_until) FROM analysis_jobs d WHERE d.workspace_id = x.workspace_id AND d.id = x.job_id) END AS record
FROM jsonb_to_recordset($1::jsonb) AS x(job_id bigint, workspace_id text, job_type text, subject_type text, subject_id text)
LEFT JOIN tenant_configs c ON c.workspace_id = x.workspace_id AND c.active
LEFT JOIN interactions i ON x.subject_type = 'interaction' AND i.workspace_id = x.workspace_id AND i.interaction_id = x.subject_id;
