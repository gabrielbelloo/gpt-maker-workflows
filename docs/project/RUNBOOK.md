# Runbook

Status: **PENDENTE DE INVESTIGAÇÃO** — procedimentos operacionais serão escritos à medida que forem testados.

## Ambiente local (fatos levantados em 2026-12-16)
- Stack: repositório `../n8n-waha-local` (`docker-compose.yml`): serviços `n8n` (imagem local `n8nio/n8n:latest` = 2.18.4), `postgres` (`postgres:latest`), `redis`, `waha` (`devlikeapro/waha:latest`).
- Estado: containers parados há ~8 semanas.
- Observações:
  - n8n usa SQLite no volume (sem variáveis `DB_TYPE`/`DB_POSTGRESDB_*`); Redis não é usado pelo n8n.
  - Postgres da stack publica 5432, em conflito com o container `ic-pg` de outro projeto → mudar para 5434 (autorizado).
  - WAHA sem API key e com dashboard sem senha; portas em `0.0.0.0` → proteger (autorizado).
  - `.env` daquele repositório não está no `.gitignore` (não versionado hoje).
- Docker 29.9.3, Node 24.14.0 e Python 3.14.3 disponíveis na máquina.

## Procedimentos
| Procedimento | Estado |
|---|---|
| Subir a stack local | Pendente (após ajustes) |
| Criar banco `gptm_intel` e usuário | Pendente |
| Aplicar migrações | Pendente |
| Configurar Cloudflare Tunnel | Pendente |
| Importar/exportar workflows | Pendente |
| Configurar credenciais no n8n (GPT Maker, Google, WAHA) | Pendente |
| Backup e restauração | Pendente |
| Reprocessar eventos com falha | Pendente |
| Rollback de workflow | Pendente |
