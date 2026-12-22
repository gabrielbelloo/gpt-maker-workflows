-- Grava a coleta. Idempotente: o mesmo dia/modelo é atualizado com o valor mais recente da API.
-- $1 saldos [{workspace_id, credits, plan_status}]; $2 consumo [{workspace_id, agent_id, day, model, credits}].
WITH b AS (
  INSERT INTO credit_balance_snapshots (workspace_id, credits, plan_status)
  SELECT workspace_id, credits, plan_status FROM jsonb_to_recordset($1::jsonb) AS x(workspace_id text, credits bigint, plan_status text)
  ON CONFLICT (workspace_id, taken_at) DO NOTHING
  RETURNING 1
), u AS (
  INSERT INTO daily_credit_usages AS t (workspace_id, agent_id, day, model, credits)
  SELECT workspace_id, agent_id, day, model, credits
    FROM jsonb_to_recordset($2::jsonb) AS x(workspace_id text, agent_id text, day date, model text, credits numeric)
  ON CONFLICT (workspace_id, agent_id, day, model) DO UPDATE SET credits = EXCLUDED.credits, fetched_at = now()
  RETURNING 1
)
SELECT (SELECT count(*) FROM b) AS balances, (SELECT count(*) FROM u) AS usages;
