-- Versão 2 da configuração do sandbox: acrescenta a chave da credencial do GPT Maker
-- usada pelo subworkflow GPTM | CORE | GPTMAKER | CLIENTE (D-044). Idempotente.

INSERT INTO tenant_configs (workspace_id, version, config, active, created_by)
SELECT workspace_id, 2,
       config || '{"gptmaker": {"credential_key": "sandbox"}}'::jsonb,
       false, 'seed:0002_sandbox_gptmaker_credential'
FROM tenant_configs
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND version = 1
ON CONFLICT (workspace_id, version) DO NOTHING;

-- Ativa a versão 2 (desativa as demais primeiro por causa do índice de "uma ativa").
UPDATE tenant_configs SET active = false
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND version <> 2 AND active;
UPDATE tenant_configs SET active = true
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND version = 2 AND NOT active;
