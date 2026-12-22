-- 0009: créditos (automação 14, D-067). Sem dados pessoais: fora da retenção. Reversão: 0009_credits.down.sql
CREATE TABLE credit_balance_snapshots (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    taken_at     timestamptz NOT NULL DEFAULT now(),
    credits      bigint      CHECK (credits >= 0),      -- nulo: a API não devolveu saldo finito
    plan_status  text,                                  -- TRIAL / ACTIVE / PAST_DUE / CANCELED (API)
    PRIMARY KEY (workspace_id, taken_at)
);

CREATE TABLE daily_credit_usages (
    workspace_id text        NOT NULL REFERENCES tenants (workspace_id),
    agent_id     text        NOT NULL,                  -- sem FK: o histórico sobrevive ao agente
    day          date        NOT NULL,                  -- dia da API (horário de Brasília)
    model        text        NOT NULL,
    credits      numeric     NOT NULL CHECK (credits >= 0),
    fetched_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, agent_id, day, model)
);
CREATE INDEX daily_credit_usages_workspace_day ON daily_credit_usages (workspace_id, day);
