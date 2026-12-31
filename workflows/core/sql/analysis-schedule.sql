-- Agenda análises de todos os clientes ativos conforme tenant_configs.config.analysis.tasks:
--   {"<tarefa>": {"trigger": "conversation_idle" | "conversation_daily" | "interaction_finished" | "opportunity_open" | "agent_changed", "prompt_version": "vN", "enabled": true}}
-- Conversa: due_at = última mensagem do cliente + idle_minutes (padrão 15; D-040; a tarefa pode ter o seu, D-080); cada mensagem nova reprograma.
-- Conversa por dia (D-079): due_at = 02h00 (Brasília) do dia seguinte à primeira mensagem nova do cliente, sem reprogramar; o que
-- chegar até lá entra na mesma análise. Não depende de o atendimento ser encerrado.
-- Fim de atendimento: due_at = agora, assim que a sincronização leu a conversa até o fim (resposta de pessoa da empresa só chega
-- por ela) e um por vez em cada conversa, do mais antigo para o mais novo: a análise seguinte conhece o resultado da anterior (D-076).
-- Só mensagens/atendimentos das últimas max_message_age_hours (padrão 48; a tarefa pode ter a sua, até 90 dias, para ler o histórico)
-- e nunca tráfego sintético, chats/canais excluídos ou agentes que não sejam 'analyzed'. Idempotente:
-- não reagenda o que um job já cobre (covered_until).
-- Oportunidade aberta: due_at = agora, uma vez por mensagem nova do cliente que o radar já analisou (D-074). Conversa sem
-- oportunidade não gasta crédito; os filtros de agente, canal e tráfego sintético já valeram para o radar.
-- Agente mudou: due_at = agora, uma vez por versão dos textos do agente (agent_snapshots.changed_at, D-082). Texto igual não gasta
-- crédito; análise que falhou é tentada de novo depois da próxima verificação semanal.
WITH
cfg AS (
  SELECT t.workspace_id, c.config->'analysis' AS a,
         LEAST(GREATEST(COALESCE((c.config->'analysis'->>'idle_minutes')::int, 15), 1), 1440) AS idle,
         LEAST(GREATEST(COALESCE((c.config->'analysis'->>'max_message_age_hours')::int, 48), 1), 720) AS max_age,
         ARRAY(SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_chat_types', '[]'))) AS excluded_types,
         ARRAY(SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_context_prefixes', '[]'))) AS excluded_prefixes
  FROM tenants t
  JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  WHERE t.status = 'active' AND jsonb_typeof(c.config->'analysis'->'tasks') = 'object'
),
tasks AS (
  SELECT cfg.workspace_id, LEAST(GREATEST(COALESCE((e.value->>'idle_minutes')::int, cfg.idle), 1), 1440) AS idle, cfg.excluded_types, cfg.excluded_prefixes, e.key AS task, e.value->>'trigger' AS trig,
         LEAST(GREATEST(COALESCE((e.value->>'max_message_age_hours')::int, cfg.max_age), 1), 2160) AS max_age
  FROM cfg, jsonb_each(cfg.a->'tasks') AS e
  WHERE jsonb_typeof(e.value) = 'object'
    AND e.value->>'trigger' IN ('conversation_idle', 'conversation_daily', 'interaction_finished', 'opportunity_open', 'agent_changed')
    AND COALESCE(e.value->>'enabled', 'true') <> 'false'
    AND e.key ~ '^[a-z][a-z0-9_]{0,39}$'
),
conv AS (
  SELECT tk.workspace_id, tk.task, tk.trig, tk.idle, m.chat_id, max(m.sent_at) AS last_user_at
  FROM tasks tk
  JOIN messages m ON m.workspace_id = tk.workspace_id AND m.role = 'user'
                 AND m.sent_at > now() - make_interval(hours => tk.max_age)
  JOIN chats c ON c.workspace_id = m.workspace_id AND c.chat_id = m.chat_id
  WHERE tk.trig IN ('conversation_idle', 'conversation_daily')
    AND NOT c.is_synthetic
    AND (c.chat_type IS NULL OR NOT (c.chat_type = ANY (tk.excluded_types)))
    AND NOT EXISTS (SELECT 1 FROM unnest(tk.excluded_prefixes) AS p(x) WHERE starts_with(c.context_id, p.x))
    AND EXISTS (SELECT 1 FROM agents ag WHERE ag.workspace_id = c.workspace_id AND ag.agent_id = c.agent_id AND ag.role = 'analyzed')
  GROUP BY tk.workspace_id, tk.task, tk.trig, tk.idle, m.chat_id
),
fresh AS ( -- conversas com mensagem que nenhum job cobre
  SELECT * FROM conv
  WHERE NOT EXISTS (SELECT 1 FROM analysis_jobs x
                     WHERE x.workspace_id = conv.workspace_id AND x.job_type = conv.task AND x.subject_type = 'chat'
                       AND x.subject_id = conv.chat_id AND x.status <> 'pending' AND x.covered_until >= conv.last_user_at)
),
conv_up AS (
  INSERT INTO analysis_jobs AS j (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
  SELECT workspace_id, task, 'chat', chat_id, last_user_at, last_user_at + make_interval(mins => idle)
  FROM fresh WHERE trig = 'conversation_idle'
  ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO UPDATE
    SET covered_until = EXCLUDED.covered_until, due_at = EXCLUDED.due_at, updated_at = now()
    WHERE EXCLUDED.covered_until > j.covered_until
  RETURNING (xmax = 0) AS inserted
),
day_up AS (
  INSERT INTO analysis_jobs AS j (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
  SELECT workspace_id, task, 'chat', chat_id, last_user_at,
         (date_trunc('day', last_user_at AT TIME ZONE 'America/Sao_Paulo') + interval '1 day 2 hours') AT TIME ZONE 'America/Sao_Paulo'
  FROM fresh WHERE trig = 'conversation_daily'
  ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO UPDATE
    SET covered_until = EXCLUDED.covered_until, updated_at = now()
    WHERE EXCLUDED.covered_until > j.covered_until
  RETURNING (xmax = 0) AS inserted
),
fin AS (
  SELECT DISTINCT ON (tk.workspace_id, tk.task, i.chat_id) tk.workspace_id, tk.task, i.interaction_id, i.resolved_at
  FROM tasks tk
  JOIN interactions i ON i.workspace_id = tk.workspace_id AND i.status = 'RESOLVED'
                     AND i.resolved_at > now() - make_interval(hours => tk.max_age)
  JOIN chats c ON c.workspace_id = i.workspace_id AND c.chat_id = i.chat_id
              AND c.synced_at > i.resolved_at AND c.messages_synced_at >= LEAST(c.last_message_at, i.resolved_at)
  WHERE tk.trig = 'interaction_finished'
    AND (i.channel_type IS NULL OR NOT (i.channel_type = ANY (tk.excluded_types)))
    AND EXISTS (SELECT 1 FROM agents ag WHERE ag.workspace_id = i.workspace_id AND ag.agent_id = i.agent_id AND ag.role = 'analyzed')
    AND NOT c.is_synthetic
    AND NOT EXISTS (SELECT 1 FROM unnest(tk.excluded_prefixes) AS p(x) WHERE starts_with(c.context_id, p.x))
    -- Já terminado: tem job e nenhum em aberto (nova tentativa fecha um e abre outro).
    AND (NOT EXISTS (SELECT 1 FROM analysis_jobs x WHERE x.workspace_id = i.workspace_id AND x.job_type = tk.task AND x.subject_type = 'interaction' AND x.subject_id = i.interaction_id)
      OR EXISTS (SELECT 1 FROM analysis_jobs x WHERE x.workspace_id = i.workspace_id AND x.job_type = tk.task AND x.subject_type = 'interaction' AND x.subject_id = i.interaction_id
                    AND x.status IN ('pending', 'running')))
  ORDER BY tk.workspace_id, tk.task, i.chat_id, i.resolved_at, i.interaction_id
),
fin_up AS (
  INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
  SELECT workspace_id, task, 'interaction', interaction_id, resolved_at, now()
  FROM fin
  WHERE NOT EXISTS (SELECT 1 FROM analysis_jobs x
                     WHERE x.workspace_id = fin.workspace_id AND x.job_type = fin.task AND x.subject_type = 'interaction'
                       AND x.subject_id = fin.interaction_id)
  ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO NOTHING
  RETURNING 1
),
opp_up AS (
  INSERT INTO analysis_jobs AS j (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
  SELECT tk.workspace_id, tk.task, 'chat', o.chat_id, o.last_customer_message_at, now()
  FROM tasks tk
  JOIN opportunities o ON o.workspace_id = tk.workspace_id AND o.status = 'open'
                      AND o.last_customer_message_at > now() - make_interval(hours => tk.max_age)
  WHERE tk.trig = 'opportunity_open'
    AND NOT EXISTS (SELECT 1 FROM analysis_jobs x
                     WHERE x.workspace_id = o.workspace_id AND x.job_type = tk.task AND x.subject_type = 'chat'
                       AND x.subject_id = o.chat_id AND x.status <> 'pending' AND x.covered_until >= o.last_customer_message_at)
  ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO UPDATE
    SET covered_until = EXCLUDED.covered_until, updated_at = now()
    WHERE EXCLUDED.covered_until > j.covered_until
  RETURNING (xmax = 0) AS inserted
),
agent_up AS (
  INSERT INTO analysis_jobs AS j (workspace_id, job_type, subject_type, subject_id, covered_until, due_at)
  SELECT tk.workspace_id, tk.task, 'agent', s.agent_id, s.changed_at, now()
  FROM tasks tk
  JOIN agent_snapshots s ON s.workspace_id = tk.workspace_id AND s.items <> '[]'::jsonb
  JOIN agents ag ON ag.workspace_id = s.workspace_id AND ag.agent_id = s.agent_id AND ag.role = 'analyzed'
  WHERE tk.trig = 'agent_changed'
    AND NOT EXISTS (SELECT 1 FROM analysis_jobs x
                     WHERE x.workspace_id = s.workspace_id AND x.job_type = tk.task AND x.subject_type = 'agent' AND x.subject_id = s.agent_id
                       AND x.covered_until >= s.changed_at AND (x.status IN ('running', 'done') OR (x.status <> 'pending' AND x.finished_at > s.checked_at)))
  ON CONFLICT (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending' DO UPDATE
    SET covered_until = EXCLUDED.covered_until, updated_at = now()
    WHERE EXCLUDED.covered_until > j.covered_until
  RETURNING (xmax = 0) AS inserted
)
SELECT (SELECT count(*) FROM conv_up WHERE inserted) + (SELECT count(*) FROM day_up WHERE inserted) AS conversation_jobs_created,
       (SELECT count(*) FROM conv_up WHERE NOT inserted) + (SELECT count(*) FROM day_up WHERE NOT inserted) AS conversation_jobs_rescheduled,
       (SELECT count(*) FROM fin_up) AS interaction_jobs_created,
       (SELECT count(*) FROM opp_up WHERE inserted) AS opportunity_jobs_created,
       (SELECT count(*) FROM agent_up WHERE inserted) AS agent_jobs_created;
