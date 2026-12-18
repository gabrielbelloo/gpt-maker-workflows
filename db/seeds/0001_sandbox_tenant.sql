-- Cadastro do workspace sandbox (D-025) como cliente, com a configuração do piloto.
-- Idempotente: pode rodar várias vezes. Valores das regras: Grill (GRILL_DECISIONS.md) e D-030, D-039, D-040.
-- Não contém segredos nem dados pessoais.

INSERT INTO tenants (workspace_id, name, status)
VALUES ('3FD62463B3B6203B7502DAA342B74000', 'Sandbox (Meu Workspace)', 'active')
ON CONFLICT (workspace_id) DO UPDATE SET name = EXCLUDED.name, updated_at = now();

INSERT INTO tenant_configs (workspace_id, version, config, active, created_by)
VALUES (
    '3FD62463B3B6203B7502DAA342B74000', 1,
    '{
      "shadow_mode": true,
      "analysis": {
        "workspace_id": "3FD62463B3B6203B7502DAA342B74000",
        "agent_id": "3FD7854EF6F140CDD83C36C26FA740BB",
        "model": "GPT_6_LUNA",
        "fallback_model": "CLAUDE_5_5_HAIKU",
        "idle_minutes": 15,
        "excluded_context_prefixes": ["gptm-analyst-", "gptm-lab-"],
        "excluded_chat_types": ["API"]
      },
      "alerts": {
        "provider": "gptmaker",
        "channel_id": "3FDD0BECA338F1DFF82D1E470A5E07B8",
        "recipients": []
      },
      "sheets": {"spreadsheet_id": null},
      "crm": {"adapter": "canonical_only"},
      "rules": {
        "intent": {"hot_score": 70, "products": []},
        "recovery": {"min_score": 50, "idle_days": 3, "max_attempts": 2, "interval_days": 7},
        "crm_update": {"min_confidence": 0.8},
        "unresolved": {"return_window_days": 7},
        "credits": {"anomaly_factor": 2, "median_window_days": 14},
        "bottlenecks": {"percentile": 90, "window_weeks": 4},
        "history_import_days": 90
      }
    }'::jsonb,
    true, 'seed:0001_sandbox_tenant'
)
ON CONFLICT (workspace_id, version) DO NOTHING;

-- O analista não entra nas análises.
INSERT INTO agents (workspace_id, agent_id, name, role)
VALUES ('3FD62463B3B6203B7502DAA342B74000', '3FD7854EF6F140CDD83C36C26FA740BB', 'GPTM | ANALISTA | POC', 'analyst')
ON CONFLICT (workspace_id, agent_id) DO UPDATE SET role = 'analyst';
