-- Consumo dos últimos 60 dias por cliente, para anomalia, projeção e relatório.
-- $1: só este workspace, ou vazio (todos os ativos). first_days: primeiro consumo conhecido de cada agente.
SELECT t.workspace_id, t.name, c.config->'rules'->'credits' AS credit_rules, s.credits AS balance, s.plan_status, s.taken_at AS balance_at,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('agent_id', d.agent_id, 'day', d.day))
                   FROM (SELECT agent_id, min(day) AS day FROM daily_credit_usages WHERE workspace_id = t.workspace_id GROUP BY agent_id) d), '[]'::jsonb) AS first_days,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('agent_id', u.agent_id, 'agent_name', a.name, 'day', u.day, 'model', u.model, 'credits', u.credits)
                                  ORDER BY u.day, u.agent_id, u.model)
                   FROM daily_credit_usages u LEFT JOIN agents a ON a.workspace_id = u.workspace_id AND a.agent_id = u.agent_id
                  WHERE u.workspace_id = t.workspace_id AND u.day >= current_date - 60), '[]'::jsonb) AS usages
  FROM tenants t
  LEFT JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
  LEFT JOIN LATERAL (SELECT credits, plan_status, taken_at FROM credit_balance_snapshots
                      WHERE workspace_id = t.workspace_id ORDER BY taken_at DESC LIMIT 1) s ON true
 WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1)
 ORDER BY t.workspace_id;
