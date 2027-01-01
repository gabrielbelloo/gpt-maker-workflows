# Runbook

Status: procedimentos marcados **testado** foram executados em 2026-12-17; os demais seguem `PENDENTE DE INVESTIGAÇÃO`.

## Ambiente local

Stack no repositório `../n8n-waha-local` (privado). Ajustes do projeto mesclados na `main` daquele repositório em 2026-12-17.

| Serviço | Imagem fixada | Porta no host | Estado em 2026-12-17 |
|---|---|---|---|
| n8n | `n8nio/n8n:3.6.6` | `127.0.0.1:5678` | No ar; `/healthz` 200; SQLite interno (sem `DB_TYPE`) |
| postgres | `postgres:18.3` | `127.0.0.1:5434` | No ar |
| redis | `redis:8.6.2` | `127.0.0.1:6379` | Parado (n8n não usa) |
| waha | `devlikeapro/waha:2026.9.2` (CORE, engine GOWS) | `127.0.0.1:3000` | No ar; sessão `default` **FAILED, sem conta conectada** |

Postgres, Redis e WAHA: tags criadas localmente (`docker tag`) a partir das imagens já baixadas. n8n: atualizado de 2.18.4 para 3.6.6 (ver abaixo).

### Subir / parar (testado)
```powershell
docker compose -f ..\n8n-waha-local\docker-compose.yml up -d postgres n8n
```
```powershell
docker compose -f ..\n8n-waha-local\docker-compose.yml stop
```

### WAHA (subido em 2026-12-17 por decisão do usuário)
- A sessão de WhatsApp `default` está **FAILED, sem conta conectada**: nenhuma mensagem é recebida nem enviada. Para usar o WAHA é preciso reconectar lendo o QR code no dashboard (ação do usuário).
- Há um workflow **ativo** no n8n (`Agente de IA de Agendamento`, webhook `/webhook/webhook`) ligado ao WAHA. O WAHA envia eventos para `/webhook-test/waha`, que só responde com o editor escutando. Ao reconectar uma conta, revisar essa ligação.

### WAHA protegido (testado)
- Sem chave: HTTP 401; com chave (`X-Api-Key`): 200; dashboard sem login: 401.
- A credencial `WAHA account` do n8n foi atualizada com a nova chave e o n8n alcança `http://waha:3000` com ela (testado).
- `WAHA_API_KEY=sha512:<hash>`, usuário/senha do dashboard e do Swagger vêm do `.env` da stack.
- Clientes enviam a chave em texto no header `X-Api-Key` (variável `WAHA_API_KEY_PLAIN_FOR_CLIENTS` no `.env` da stack).

### Banco do projeto (testado)
- Banco `gptm_intel`, dono `gptm_intel` (sem superusuário, sem `CREATEDB`/`CREATEROLE`), `CONNECT` revogado de `PUBLIC`.
- Credenciais em `.env` deste repositório (`GPTM_DB_*`). Login TCP com senha (scram) confirmado; porta 5434 acessível do host.
- Superusuário do cluster: o papel criado na inicialização original do volume. **O `POSTGRES_USER` atual do `.env` da stack não existe no cluster** (o volume foi criado com outro usuário). Administração feita via socket local dentro do container.

### Inventário do n8n (testado via CLI, sem subir o servidor)
- Versão 3.6.6 (desde 2026-12-17; inventário feito na 2.18.4). Community nodes instalados: `n8n-nodes-waha@2024.11.5` e, desde 2026-12-17, `@gptmaker/n8n-nodes-gptmaker@1.0.5`.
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

### Atualização do n8n 2.18.4 → 3.6.6 (testado em 2026-12-17)
1. Backup com o n8n parado, em `C:\Users\gabriel\Documents\GitHub\n8n-waha-local-backups\2026-12-17-pre-n8n3\` (fora dos repositórios): `n8n_data.tgz` (SQLite + chave de criptografia), `pgdata.tgz`, `pg_dumpall.sql.gz`, `waha_sessions.tgz`, `waha_media.tgz`. **Contém segredos — não versionar nem compartilhar.**
2. Varredura dos workflows: nenhum node removido no 3.0, nenhum `$env`, nenhum `$getPairedItem`. Os dois `AI SDR whatsapp` (inativos) usam AI Agent v1.6 — o guia do 3.0 diz que o "AI Agent v1" foi removido: **verificar esses dois antes de usá-los**.
3. Ensaio: 3.6.6 sobre uma cópia do volume (`gptm_n8n_upgrade_test`): migrações concluídas, `n8n-nodes-waha` e `@gptmaker/n8n-nodes-gptmaker` carregados, workflow ativo continua ativo. Volume de teste removido depois.
4. Na stack: imagem `n8nio/n8n:3.6.6` e `N8N_UNVERIFIED_PACKAGES_ENABLED: true` (o 3.0 deixou de carregar pacotes não verificados por padrão).

**Rollback:** trocar a imagem de volta **não** desfaz as migrações do banco. Para voltar à 2.18.4, parar o n8n e restaurar `n8n_data.tgz` no volume `n8n-waha-local_n8n_data`.

Aviso não resolvido: o modo interno do task runner está obsoleto e o runner Python interno não sobe (sem Python na imagem). Não afeta Code nodes em JavaScript.

## Banco do projeto: migrações, cadastro e backup (testado em 2026-12-18)
Pré-requisito: Postgres da stack no ar (`docker compose -f ..\n8n-waha-local\docker-compose.yml up -d postgres`). Os scripts usam `docker exec` no container `n8n-waha-local-postgres-1` e leem a senha do `.env` (nunca na linha de comando).
```powershell
python -I db/migrate.py status
```
```powershell
python -I db/migrate.py up
```
```powershell
python -I db/migrate.py down --steps 1
```
```powershell
python -I db/seed.py 0001_sandbox_tenant.sql
```
```powershell
python -I db/backup.py backup
```
```powershell
python -I db/backup.py restore-test
```
- Migrações: `db/migrations/NNNN_nome.sql` + `NNNN_nome.down.sql`; cada uma em transação única com registro em `schema_migrations` (checksum). Arquivo alterado depois de aplicado bloqueia o `up`.
- Backups em `..\n8n-waha-local-backups\gptm_intel\` (ou `GPTM_BACKUP_DIR`), mantidos os 14 mais recentes. **Podem conter dados pessoais.**
- Restauração real: `pg_restore` num banco novo, conferir com `restore-test`, depois trocar. O teste usa o banco temporário `gptm_intel_restore_test` e o apaga.
- Testes: `python -I tests/db/test_core_base.py` (cria e apaga `gptm_intel_test`). Com `GPTM_DB_KEEP_OPEN=1` no ambiente, qualquer suíte de `tests/db/` roda cerca de 5 vezes mais rápido; no máximo duas ao mesmo tempo.

### Agendar o backup diário (a fazer pelo usuário)
Cria a tarefa "GPTM gptm_intel backup" às 03:00, que também roda assim que o PC ligar se tiver perdido o horário. Precisa do Docker e do Postgres da stack no ar.
```powershell
Register-ScheduledTask -TaskName "GPTM gptm_intel backup" -Action (New-ScheduledTaskAction -Execute (Get-Command python).Source -Argument "-I db\backup.py backup" -WorkingDirectory "C:\Users\gabriel\Documents\GitHub\gpt-maker-workflows") -Trigger (New-ScheduledTaskTrigger -Daily -At 3am) -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable)
```
Conferir: `Get-ScheduledTask -TaskName "GPTM gptm_intel backup"`. Remover: `Unregister-ScheduledTask -TaskName "GPTM gptm_intel backup" -Confirm:$false`.

## Credenciais e workflows do projeto no n8n (testado em 2026-12-18)
- `python -I workflows/tools/import_credentials.py` cria/atualiza `GPTM | GPT Maker | sandbox` (`gptMakerApi`, id `gptmSandboxGptMk`) e `GPTM | Postgres | gptm_intel` (`postgres`, id `gptmIntelPgCred1`, host `postgres:5432` na rede da stack). Os valores vêm do `.env` pelo stdin; o arquivo temporário no container é apagado.
- Build, importação e testes dos workflows: ver `workflows/core/README.md`.
- Sincronização manual do sandbox sem publicar nada: `python -I workflows/tools/n8n.py run gptmTestSync0001` (duas execuções seguidas).
- Trava de sincronização presa (execução interrompida) expira em 55 min; para liberar antes, no `gptm_intel`: `UPDATE sync_locks SET locked_until = now() WHERE workspace_id = '<ws>';`.
- Depois de mudar o cliente CORE, publicar de novo `gptmCoreGptmCli1` (a sincronização o chama por ID).
- O `n8n execute` do 3.6.6 não devolve dados; `workflows/tools/n8n.py run` lê a última execução `cli` do SQLite do n8n em modo somente leitura.
- O teste `gptmTestGptmCli1` tem um caso que falha de propósito ("caminho inválido"); com o cliente publicado, o tratamento de erros grava esse registro em `processing_failures`: apague-o depois do teste (`workflow = 'GPTM | CORE | GPTMAKER | CLIENTE'` e `error_message LIKE '%caminho inválido%'`).
- Subworkflows chamados por ID precisam estar publicados (n8n 3.6.6). Publicar exige autorização do usuário; publicados em 2026-12-18: `gptmCoreGptmCli1` e `gptmCoreErrosTrt`; em 2026-12-19: `gptmCoreSyncWs01` e `gptmCoreSyncApi1` (agendador ativo, de hora em hora). O n8n em execução registra o gatilho na hora, sem reiniciar.
- **Importar um workflow publicado o despublica** (confirmado em 2026-12-19 com o cliente: a sincronização ficaria sem cliente até a próxima publicação). Só importe um workflow publicado com autorização para publicar a versão nova; para voltar à versão autorizada, importe a do commit publicado e publique de novo. Versão publicada do cliente: commit `734e32f` (leitura + conversa do analista, autorizada em 2026-12-19):

```powershell
git show 734e32f:workflows/core/gptm-core-gptmaker-cliente.json > "$env:TEMP\cliente-publicado.json"; python -I workflows/tools/n8n.py import "$env:TEMP\cliente-publicado.json"
```

- Publicar (ou republicar) a versão importada:

```powershell
docker exec -u node n8n-waha-local-n8n-1 n8n publish:workflow --id=gptmCoreGptmCli1
```

```powershell
docker exec -u node n8n-waha-local-n8n-1 n8n publish:workflow --id=gptmCoreErrosTrt
```

Parar a sincronização automática (desativa o agendador; o resto continua publicado):

```powershell
docker exec -u node n8n-waha-local-n8n-1 n8n unpublish:workflow --id=gptmCoreSyncApi1
```

Analista (2.5): jobs `failed` podem voltar para a fila depois de corrigir a causa (o agendamento não os recria para as mesmas mensagens), no `gptm_intel`:
`UPDATE analysis_jobs SET status = 'pending', attempts = 0, due_at = now(), last_error = NULL, finished_at = NULL WHERE status = 'failed' AND workspace_id = '<ws>' AND NOT EXISTS (SELECT 1 FROM analysis_jobs p WHERE p.workspace_id = analysis_jobs.workspace_id AND p.job_type = analysis_jobs.job_type AND p.subject_type = analysis_jobs.subject_type AND p.subject_id = analysis_jobs.subject_id AND p.status = 'pending');`

Webhooks (2.4): reprocessar eventos com falha depois de ajustar o contrato ou o código (a normalização é idempotente), no `gptm_intel`:
`UPDATE inbound_events SET status = 'pending', attempts = 0, next_attempt_at = NULL, error = NULL WHERE status = 'failed' AND workspace_id = '<ws>';`
Rejeitados (`status = 'rejected'`) só voltam à fila depois de corrigir o motivo (ex.: agente cadastrado); a chave deles começa com `rejected:`, então um reenvio do GPT Maker entra como evento novo.
Fila: `SELECT status, count(*) FROM inbound_events GROUP BY 1;`. Ao reiniciar depois de uma queda, o n8n recupera execuções interrompidas e pode disparar de novo o tratamento de erros de execuções antigas (visto em 2026-12-19): conferir `processing_failures` recentes antes de agir.

Ações externas (2.6a): `SELECT status, action_type, count(*) FROM external_actions GROUP BY 1, 2;` no `gptm_intel`.
- Ação `uncertain` (timeout, 5xx ou execução interrompida): **não repetir às cegas**. Conferir no GPT Maker se o efeito aconteceu (ex.: a mensagem está no chat/canal). Se aconteceu: `UPDATE external_actions SET status = 'executed', error = error || ' | conferido: feito', updated_at = now() WHERE id = <id> AND status = 'uncertain';`. Se não aconteceu e ainda faz sentido: `UPDATE external_actions SET status = 'approved', locked_until = NULL, updated_at = now() WHERE id = <id> AND status = 'uncertain' AND expires_at > now();` (o executor manda uma vez). Senão: `status = 'failed'`.
- Ação `failed`: corrigir a causa (canal desconectado, destinatário, credencial) e pedir de novo com outra chave de idempotência; não reabrir a mesma linha.
- Parar todos os envios de um cliente: `UPDATE tenants SET status = 'paused' WHERE workspace_id = '<ws>';` (o executor só reivindica clientes ativos).

Conferir a última sincronização (os workflows de sincronização não guardam execuções bem-sucedidas): `SELECT resource, last_seen_at, last_run_at FROM sync_watermarks;` e `SELECT * FROM sync_locks;` no `gptm_intel`; falhas em `processing_failures`.

## Túnel dos webhooks (2.8, testado em 2026-12-21)
Na stack (`..\n8n-waha-local`, branch `feat/gptm-webhook-tunnel`):
```powershell
docker compose --profile tunnel up -d --no-deps webhook-proxy cloudflared
```
```powershell
docker compose logs cloudflared | Select-String trycloudflare.com
```
```powershell
docker compose --profile tunnel stop webhook-proxy cloudflared
```
- URL de cada evento: `<endereço do túnel>/webhook/5b1a0000-aaaa-4bbb-8ccc-000000000001/gptm/<GPTM_WEBHOOK_SECRET_SANDBOX>/<evento>`; o segredo só no `.env`.
- O endereço muda a cada início do `cloudflared`: os webhooks configurados no agente param de chegar (precisam ser reconfigurados com autorização). Ao encerrar a captura, esvaziar os webhooks do agente antes de parar o túnel.
- Conferência: fora do caminho do webhook tudo deve responder 404.
- O endereço novo pode levar alguns minutos para entrar no DNS, mesmo com o túnel conectado (4 min em 2026-12-22): esperar, sem recriar o contêiner. Se o log não mostrar endereço novo após uma queda do Docker, recriar só o `cloudflared` (`up -d --no-deps --force-recreate cloudflared`).

## Planilha (2.6b, testado em 2026-12-30)
- Credencial `googleSheetsOAuth2Api` do n8n, id `6rm9XhWqLDBIzOPv` (nome "Google Sheets account 2"; mudar o nome não afeta os workflows, apagar ou recriar sim). App do Google em modo pessoal (D-071).
- Login: abrir o n8n por `http://localhost:5678`. Por `127.0.0.1` o retorno do Google falha com "Unauthorized" (a sessão fica presa ao outro endereço). `invalid_client`: chave secreta errada; gerar outra.
- Id da planilha: `sheets.spreadsheet_id` na versão 5 da configuração do sandbox, só no banco local. Não reaplicar `db/seeds/0002` ou `0003`.
- Cliente novo: `PLANILHA | CRIAR` e depois uma versão nova da configuração com o id.
- `GPTM | CORE | APROVACAO | LEITURA` (a cada 5 minutos) e `GPTM | ESTRATEGICO | CREDITOS | RELATORIO` (todo dia às 08h30) ativos desde 2026-12-30 (autorizado). **Mensagem aprovada na planilha é enviada pelo `ACAO | EXECUTOR`.** Para parar: `docker exec -u node n8n-waha-local-n8n-1 n8n unpublish:workflow --id=gptmCoreAprLei01` e `--id=gptmEstCredRel1`.
- `GPTM | VENDEDOR | IDENTIDADE | VINCULO` (a cada 15 minutos) ativo desde 2026-12-30 (autorizado); escreve na aba "Identidade". Para parar: `docker exec -u node n8n-waha-local-n8n-1 n8n unpublish:workflow --id=gptmVenIdeVin01`.
- Antes de ativar o `ANALISTA | EXECUTOR`: conferir que `GET /v2/agent/{agentId}/idle-actions` do analista tem `actions` vazio (cada ação disparada gasta 1 crédito a mais por análise).
- `GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE` (a cada 5 minutos) **não ativado**. Precisa de: `ANALISTA | EXECUTOR` ativo, `analysis.tasks.intent` = `{"trigger": "conversation_idle", "prompt_version": "v2"}` na configuração, produtos em `rules.intent.products` e um agente com `role = 'analyzed'`.
- `GPTM | VENDEDOR | CRM AUTOMATICO | EXTRACAO` (a cada 5 minutos) **não ativado**. Precisa do radar funcionando e de `analysis.tasks.crm_extract` = `{"trigger": "opportunity_open", "prompt_version": "v1"}` na configuração; os produtos vêm de `rules.intent.products`.
- `GPTM | VENDEDOR | RECUPERADOR | SELECAO` (a cada 5 minutos; escolhe a partir das 08h00) **não ativado**. Ordem para ativar:
  1. **Republicar o `ACAO | EXECUTOR`** (`gptmCoreAcaExe01`). A versão publicada antes da D-075 não relê a conversa e enviaria uma mensagem aprovada mesmo que o cliente já tivesse respondido.
  2. Radar (1) e `ANALISTA | EXECUTOR` ativos, planilha configurada e `analysis.tasks.recovery_draft` = `{"trigger": "stalled", "prompt_version": "v1"}`.
  3. Para as mensagens irem à fila de aprovação: `shadow_mode` = `false` **e** `rules.recovery_draft.send_enabled` = `true`. Sem isso, só rascunhos na aba "Recuperação".
  4. Opcionais em `rules.recovery_draft`: `min_score` (50), `stall_days` (3), `max_days` (30), `max_attempts` (2), `interval_days` (7), `daily_limit` (10), `channel_types` (`["Z_API", "WHATSAPP"]`), `guidelines` (orientações de texto).
- Conversas longas vão ao analista em partes (D-077). O `GPTMAKER | CLIENTE` publicado em 2026-12-31 (UTC) já aceita; voltar a uma versão anterior faria todo atendimento longo falhar com `write_not_allowed`.
- `GPTM | ATENDENTE | NAO RESOLVIDOS | ANALISE` (a cada 5 minutos) e `| RESUMO` (todo dia às 08h40) **não ativados**. Precisam de: `ANALISTA | EXECUTOR` ativo, `analysis.tasks.unresolved` = `{"trigger": "interaction_finished", "prompt_version": "v1"}` na configuração, um agente com `role = 'analyzed'` e a planilha. Não dependem do radar. Opcional: `rules.unresolved.severe_when`, lista de situações que o cliente considera graves.
- `GPTM | ESTRATEGICO | GARGALOS | INDICADORES` (`gptmEstGarInd01`, todo dia às 08h50 e 14h50) **não ativado**. Precisa de um agente com `role = 'analyzed'` e, para o alerta, de 28 dias de histórico. Opcional: `rules.bottlenecks.min_minutes` (`first_reply` 1, `human_wait` 5, `duration` 10).
- `GPTM | ESTRATEGICO | VOC | CLASSIFICACAO` (`gptmEstVocCla01`, a cada 15 minutos) e `| RELATORIO` (`gptmEstVocRel01`, todo dia às 09h00 e 15h00) **não ativados**. Precisam de: `ANALISTA | EXECUTOR` ativo, `analysis.tasks.voc` = `{"trigger": "conversation_daily", "prompt_version": "v1"}` na configuração, um agente com `role = 'analyzed'` e a planilha. Não dependem do radar. Custo: 1 crédito por conversa e por dia em que o cliente escreveu. Opcional: `rules.voc.min_people` (2), quantos clientes precisam falar de um assunto para ele aparecer como sugestão.
  - **Lista inicial de categorias:** depois de importar o histórico, ligar a tarefa com `"max_message_age_hours": 2160` (90 dias; no máximo). Cada conversa do período é analisada uma vez, até as 200 mensagens mais recentes, então o custo é de 1 crédito por conversa: contar antes. O `EXECUTOR` faz até 3 análises por minuto (cerca de 180 por hora). As sugestões aparecem na aba "Categorias". Voltar ao padrão (48 horas) depois.
- `GPTM | ESTRATEGICO | CHURN | AVALIACAO` (`gptmEstChuAva01`, a cada 15 minutos) **não ativado**. Precisa de: `ANALISTA | EXECUTOR` ativo, `analysis.tasks.churn` = `{"trigger": "conversation_idle", "idle_minutes": 60, "prompt_version": "v1"}` na configuração, um agente com `role = 'analyzed'`, `alerts` e a planilha. Não depende do radar. Os sinais "problema sem solução" e "reclamações repetidas" só existem com a 4 e a 7 ligadas; a queda de contato precisa de cerca de 2 meses de conversas. Custo: 1 crédito por conversa cada vez que o cliente para de escrever por 60 minutos.
  - Opcional: `rules.churn.points`, pontos de cada sinal (inteiros de 0 a 3; 0 desliga): `leaving` 3, `thinking` 2, `competitor` 2, `open_cases` 2, `open_case` 1, `billing` 1, `repeated_complaints` 1, `mood_drop` 1, `contact_drop` 1. 3 pontos é risco alto, 2 é médio.
  - Na aba "Retenção de clientes": `EM CONTATO`, `MANTIDO`, `PERDIDO`, `FALSO POSITIVO` ou `ABERTO`, com o Responsável. Caso encerrado sai da aba depois de 30 dias; só um sinal novo abre outro.
- `GPTM | ESTRATEGICO | ORIGEM | RELATORIO` (`gptmEstOriRel01`, todo dia às 09h10 e 15h10) **não ativado**. Precisa de um agente com `role = 'analyzed'` e da planilha. Só lê o banco e grava a aba "Origem dos contatos"; não gasta crédito.
  - A origem só existe no webhook `onNewMessage`: sem ele configurado no agente do cliente (escrita no GPT Maker, com autorização) e o túnel no ar, todo contato aparece como "Desconhecida". Vale do dia em que o webhook for ligado em diante; mensagem perdida com o computador desligado não é recuperada.
  - Ganhos e perdidos vêm da aba "Oportunidades": sem o radar (1), essas colunas ficam vazias. Cada mês continua sendo atualizado por mais 3 meses; depois, as linhas ficam como estavam.
- `GPTM | TREINADOR | AUDITOR | ANALISE` (`gptmTreAudAna01`, todo dia às 09h35 e 15h35) e `| RECOMENDACOES` (`gptmTreAudRec01`, a cada 30 minutos) **não ativados**. Precisam de `analysis.tasks.agent_audit` = `{"trigger": "agent_changed", "prompt_version": "v1"}` na configuração, de um agente com `role = 'analyzed'`, da planilha e, para a parte da IA, do `ANALISTA | EXECUTOR` ativo. Não dependem de webhook nem do histórico de conversas. Custo: 1 crédito por agente, só quando os textos dele mudam.
  - Cada agente é lido uma vez por semana, a partir de segunda. Para verificar de novo antes: `UPDATE agent_snapshots SET checked_at = checked_at - interval '7 days' WHERE agent_id = '...';` (banco local) e esperar o próximo horário.
  - Agente que não pôde ser lido por inteiro não conta como verificado: a falha fica em `processing_failures` e o próximo horário tenta de novo.
  - Na aba "Auditoria de agentes": `APLICADA`, `DESCARTADA` ou `ABERTA`, com o Responsável. Quem muda o agente é a pessoa, no GPT Maker. Recomendação aplicada que continuar aparecendo volta para a lista; descartada, não.
- `GPTM | TREINADOR | CONHECIMENTO | FONTES` (`gptmTreConFon01`, 09h20 e 15h20), `| REGISTRO` (`gptmTreConReg01`, 09h50 e 15h50) e `| SUGESTAO` (`gptmTreConSug01`, a cada 30 minutos) **não ativados**. Antes, nesta ordem:
  1. **Republicar `GPTMAKER | CLIENTE` (`gptmCoreGptmCli1`) e `APROVACAO | LEITURA` (`gptmCoreAprLei01`).** As versões ativas não conhecem a criação de treinamento: o pedido aprovado falharia, sem criar nada.
  2. Configuração do cliente: `analysis.tasks.knowledge_cluster` = `{"prompt_version": "v1"}`, `analysis.tasks.knowledge_draft` = `{"prompt_version": "v2"}`, e `rules.knowledge_draft.sources` = `[{"name": "Site", "url": "https://gptmaker.ai/sitemap.xml", "exclude": ["/en", "/es", "/preview"]}, {"name": "Documentação", "url": "https://developer.gptmaker.ai/llms.txt"}]`.
  3. Webhook `onLackKnowLedge` no agente `analyzed` (escrita no GPT Maker, com autorização), `ANALISTA | EXECUTOR` ativo e planilha. Não há histórico: só valem as perguntas que chegarem depois do webhook ligado.
  - Uma fonte cadastrada que nunca foi lida segura as análises do cliente (a linha fica "Em análise"): conferir `processing_failures` com `CONHECIMENTO FONTES` e corrigir ou tirar o endereço.
  - Custo: 1 crédito a cada 30 perguntas novas e 1 por grupo analisado, até 10 grupos por agente e semana.
  - Na aba "Perguntas sem resposta": `USAR MEU TEXTO` (com "Seu texto", de 15 a 1.000 caracteres), `RESOLVIDA`, `DESCARTADA` ou `ABERTA`, com o Responsável. O treinamento só é criado depois de aprovado na aba "Aprovações".
  - O sistema não altera nem apaga treinamento, e a API não devolve o ID do que criou: para desfazer, apagar no GPT Maker.
- **Republicar `SINCRONIZACAO | WORKSPACE` (`gptmCoreSyncWs01`) antes de importar o histórico do piloto.** A versão ativa não guarda o tipo das notificações: sem ele, a 18 não vê os pedidos de pessoa e a 4 não vê a transferência em que ninguém assumiu. Conversa já importada pela versão anterior só ganha o tipo se for lida de novo.
- O Docker Desktop não inicia com o Windows: depois de ligar o computador, abrir o Docker (`docker desktop start`). `n8n` e `postgres` voltam sozinhos. Enquanto ele está fechado nada roda; horário fixo perdido não é repetido no mesmo dia, exceto a 18, que tem dois.
- Atendimento encerrado que não foi analisado: conferir se a conversa já foi sincronizada depois do fim (`SELECT chat_id, synced_at, messages_synced_at, last_message_at FROM chats WHERE chat_id = '...'`) e se há outro atendimento da mesma conversa ainda na fila.
- Cliente que não quer contato: `NÃO CONTATAR` ou `LIBERAR` na aba "Recuperação", com o Responsável. Vale para todas as conversas da pessoa e para mensagens de qualquer automação.
- Assuntos da voz do cliente: na aba "Categorias", `APROVAR` (com "Nome final", troca o nome), `JUNTAR` (o "Nome final" é a categoria aprovada que recebe esta) ou `RECUSAR`, com o Responsável. O relatório só mostra pelo nome o que foi aprovado. Dá para voltar atrás decidindo de novo na mesma linha; recusada ou juntada fica 30 dias na aba.
- Ação `cancelled`: não foi enviada. `error` diz o motivo: `customer_replied`, `opted_out` ou `opportunity_closed`. Falha `not_checked`: não deu para ler a conversa antes de enviar; tenta de novo sozinho até 3 vezes, sem enviar.
- Testes do n8n com clientes fictícios: rodar um por vez e sem suítes de banco ao mesmo tempo (`SQLITE_BUSY` em 2026-12-30). A leitura agendada das aprovações pode registrar `tenant_not_active` de um cliente fictício apagado no meio: marcar como resolvida.
- Conferir falhas: `SELECT created_at, workflow, error_message FROM processing_failures WHERE error_message LIKE 'SHEETS%' ORDER BY id DESC LIMIT 10;`
- Falha `google_auth` no registro de falhas: abrir a credencial e entrar de novo.

## Retenção de dados (2.7, testado em 2026-12-21)
- Prévia sem efeito, todos os clientes (só conta):
```powershell
python -I -c "import sys,pathlib; sys.path.insert(0,'db'); from pg import psql; q=pathlib.Path('workflows/core/sql/retention-preview.sql').read_text(encoding='utf-8').strip().rstrip(';'); print(psql('PREPARE s AS '+q+'; EXECUTE s(12, NULL);'))"
```
- Ordem das colunas: mensagens, atendimentos, eventos, eventos abertos, eventos de atendimento, saídas do analista, ações, falhas, ações abertas, contatos, chats. Em 2026-12-21: tudo 0 (o sandbox só tem dados de dezembro de 2026).
- `GPTM | CORE | MANUTENCAO | RETENCAO` ativo desde 2026-12-22 (autorizado); roda no minuto 17 de cada hora e **apaga dados**. Conferir: `SELECT * FROM maintenance_runs ORDER BY id DESC LIMIT 10;` (só registra quando apagou algo). Reimportar o workflow o despublica: publicar de novo exige autorização. Para parar: `docker exec -u node n8n-waha-local-n8n-1 n8n unpublish:workflow --id=gptmCoreRetenc01`.
- `GPTM | ESTRATEGICO | CREDITOS | COLETA` ativo desde 2026-12-22 (autorizado); todo dia às 08h00 de Brasília, só leituras e banco local. Conferir: `SELECT * FROM credit_balance_snapshots ORDER BY taken_at DESC LIMIT 5;` (uma linha por cliente e dia). Para parar: `docker exec -u node n8n-waha-local-n8n-1 n8n unpublish:workflow --id=gptmEstCredCol1`.
- `GPTM | CORE | ACAO | EXECUTOR` ativo desde 2026-12-29 (autorizado); a cada minuto **envia** as ações aprovadas (hoje só alertas, ao telefone do modo sombra). Conferir: `SELECT id, status, source, error FROM external_actions ORDER BY id DESC LIMIT 10;`. Para parar todo envio: `docker exec -u node n8n-waha-local-n8n-1 n8n unpublish:workflow --id=gptmCoreAcaExe01`.
- Configuração ativa do sandbox: versão 5 (telefone do modo sombra e planilha), gravada só no banco. Não reaplicar `db/seeds/0002` ou `0003`: eles reativam versões anteriores.
- Conferir o que está ativo: `docker exec -u node n8n-waha-local-n8n-1 n8n list:workflow --active=true` (com `N8N_LOG_LEVEL=error` a lista não aparece).
- `more = true` por muitas horas seguidas: o volume passou do lote; aumentar `RETENTION_LIMITS.batch` em `workflows/core/src/retention.js` e regenerar.
- Aviso "itens abertos além do prazo": evento parado na fila ou ação em andamento há mais de 12 meses; resolver o item (reprocessar ou marcar `failed`/`expired`) para que a retenção o alcance.
- O expurgo não pode ser desfeito (só restaurando um backup anterior).

## Procedimentos pendentes
| Procedimento | Estado |
|---|---|
| Instalar node GPT Maker no n8n | **Testado** (ver abaixo) |
| Atualizar n8n para 3.x | **Testado** (ver abaixo) |
| Cloudflare Tunnel | Pendente (`cloudflared` não instalado) |
| Credenciais n8n: GPT Maker, Google Sheets, Postgres `gptm_intel` | GPT Maker e Postgres **testados** (2026-12-18); Google Sheets pendente |
| Migrações em `db/migrations/` | **Testado** (2026-12-18) |
| Backup e restauração | **Testado** manualmente (2026-12-18); agendamento diário pendente de autorização |
| Reprocessar eventos com falha | Pendente |
| Rollback de workflow | Pendente |
