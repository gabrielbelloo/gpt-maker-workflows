-- Reversão de 0001_core_base: remove as tabelas na ordem inversa das dependências.
DROP TABLE processing_failures;
DROP TABLE sync_watermarks;
DROP TABLE channels;
DROP TABLE agents;
DROP TABLE tenant_configs;
DROP TABLE tenants;
