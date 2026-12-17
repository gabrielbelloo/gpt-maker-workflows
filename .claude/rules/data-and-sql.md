---
paths:
  - "db/**"
  - "**/*.sql"
---

# Regra: dados e SQL

- Banco do projeto: `gptm_intel` (PostgreSQL da stack `n8n-waha-local`), usuário próprio. Nunca usar o banco interno do n8n.
- Mudanças de schema só por migração versionada em `db/migrations/` (`NNNN_descricao.sql`), com reversão documentada.
- Nomes em inglês, `snake_case`, tabelas no plural.
- Toda tabela de dados de negócio tem `workspace_id NOT NULL` e índice que começa por ele.
- Chaves únicas sobre identificadores nativos para garantir idempotência (ex.: `UNIQUE (workspace_id, message_id)`); ingestão usa `INSERT … ON CONFLICT`.
- Timestamps em `timestamptz` (UTC); registrar também o horário original recebido quando o fuso for incerto.
- Só criar tabelas/colunas com finalidade ligada a uma das 13 automações; registrar a finalidade em `docs/project/DATA_MODEL.md`.
- Alterações feitas por automações em dados comerciais guardam histórico: valor anterior, valor novo, origem, evidência, data.
- Vínculos de identidade (automação 15) em tabela de ligação reversível; nunca fundir registros fisicamente.
- Queries parametrizadas; nunca concatenar texto vindo de webhook ou de IA em SQL.
