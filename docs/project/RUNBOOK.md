# Runbook

Status: procedimentos marcados **testado** foram executados em 2026-12-17; os demais seguem `PENDENTE DE INVESTIGAÇÃO`.

## Ambiente local

Stack no repositório `../n8n-waha-local` (privado), branch `chore/gptm-local-hardening` (não enviado ao GitHub, não mesclado).

| Serviço | Imagem fixada | Porta no host | Estado em 2026-12-17 |
|---|---|---|---|
| n8n | `n8nio/n8n:2.18.4` | `127.0.0.1:5678` | No ar; `/healthz` 200; SQLite interno (sem `DB_TYPE`) |
| postgres | `postgres:18.3` | `127.0.0.1:5434` | No ar |
| redis | `redis:8.6.2` | `127.0.0.1:6379` | Parado (n8n não usa) |
| waha | `devlikeapro/waha:latest` (não fixado) | `127.0.0.1:3000` | Parado de propósito (ver abaixo) |

As tags fixadas foram criadas localmente (`docker tag`) a partir das imagens já baixadas: nenhuma versão mudou.

### Subir / parar (testado)
```powershell
docker compose -f ..\n8n-waha-local\docker-compose.yml up -d postgres n8n
```
```powershell
docker compose -f ..\n8n-waha-local\docker-compose.yml stop
```

### Por que o WAHA fica parado
Há um workflow **ativo** no n8n (`Agente de IA de Agendamento`, gatilho webhook) e o WAHA envia mensagens recebidas ao n8n. Subir o WAHA pode reconectar uma sessão de WhatsApp e acionar respostas reais. Só subir com decisão do usuário.

### WAHA protegido (configurado, não testado)
- `WAHA_API_KEY=sha512:<hash>`, usuário/senha do dashboard e do Swagger vêm do `.env` da stack.
- Clientes enviam a chave em texto no header `X-Api-Key` (variável `WAHA_API_KEY_PLAIN_FOR_CLIENTS` no `.env` da stack).
- A credencial `WAHA account` do n8n precisa ser atualizada com essa chave antes de usar o WAHA.

### Banco do projeto (testado)
- Banco `gptm_intel`, dono `gptm_intel` (sem superusuário, sem `CREATEDB`/`CREATEROLE`), `CONNECT` revogado de `PUBLIC`.
- Credenciais em `.env` deste repositório (`GPTM_DB_*`). Login TCP com senha (scram) confirmado; porta 5434 acessível do host.
- Superusuário do cluster: o papel criado na inicialização original do volume. **O `POSTGRES_USER` atual do `.env` da stack não existe no cluster** (o volume foi criado com outro usuário). Administração feita via socket local dentro do container.

### Inventário do n8n (testado via CLI, sem subir o servidor)
- Versão 2.18.4. Community nodes instalados: `n8n-nodes-waha@2024.11.5` e, desde 2026-12-17, `@gptmaker/n8n-nodes-gptmaker@1.0.5`.
- Workflows: `Agente de IA de Agendamento` (ativo, webhook), `ERROR - Agente de IA de Agendamento`, `My Sub-Workflow 1`, `AI SDR whatsapp` (2 cópias, inativos). Nenhum é do projeto GPTM.
- Credenciais (nome | tipo): Google Calendar (googleCalendarOAuth2Api), Google Gemini (googlePalmApi), Postgres (postgres), WAHA (wahaApi), Supabase (supabaseApi), Redis (redis). Nenhuma de GPT Maker ou Google Sheets.
- Comandos usados: `docker compose run --rm --no-deps --entrypoint "" n8n sh -c 'n8n export:workflow --all --output=/tmp/w.json'` e `export:credentials --all` **sem** `--decrypted`, lendo só id/nome/tipo.

### Instalar/atualizar o node GPT Maker (testado em 2026-12-17)
Instalação manual documentada pelo n8n, com versão exata e sem scripts:
```powershell
docker compose -f ..\n8n-waha-local\docker-compose.yml exec -u node n8n sh -c "cd /home/node/.n8n/nodes && npm install --save-exact --ignore-scripts @gptmaker/n8n-nodes-gptmaker@1.0.5"
```
```powershell
docker compose -f ..\n8n-waha-local\docker-compose.yml restart n8n
```
Conferir no log: `Loaded all credentials and nodes from @gptmaker/n8n-nodes-gptmaker`. Backup do `package.json` anterior em `/tmp/nodes-package.json.bak` dentro do container (some ao recriar o container).
Observação: por ter sido instalado manualmente, o pacote pode não aparecer na tela "Community nodes" do n8n (não verificado na interface).

## Procedimentos pendentes
| Procedimento | Estado |
|---|---|
| Instalar node GPT Maker no n8n | **Testado** (ver abaixo) |
| Atualizar n8n para 3.x | Aguardando decisão (ver DECISION_LOG) |
| Cloudflare Tunnel | Pendente (`cloudflared` não instalado) |
| Credenciais n8n: GPT Maker, Google Sheets, Postgres `gptm_intel` | Pendente |
| Migrações em `db/migrations/` | Pendente (Fase 2) |
| Backup e restauração | Pendente |
| Reprocessar eventos com falha | Pendente |
| Rollback de workflow | Pendente |
