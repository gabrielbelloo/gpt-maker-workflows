-- Versão 3 da configuração do sandbox: alertas pelo canal Z_API "teste", que já está conectado
-- (decisão do usuário em 2026-12-29, D-068), no lugar do canal GPTM | ALERTAS, nunca conectado. Idempotente.

INSERT INTO tenant_configs (workspace_id, version, config, active, created_by)
SELECT workspace_id, 3,
       jsonb_set(config, '{alerts,channel_id}', '"3FD9E15DC5E290B7A34B0A44ACAD6507"'::jsonb),
       false, 'seed:0003_sandbox_alert_channel'
FROM tenant_configs
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND version = 2
ON CONFLICT (workspace_id, version) DO NOTHING;

UPDATE tenant_configs SET active = false
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND version <> 3 AND active;
UPDATE tenant_configs SET active = true
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND version = 3 AND NOT active;
