# Workflows CORE

Componentes compartilhados (não são automações de negócio). Os arquivos `*.json` desta pasta são **gerados** a partir de `templates/` por `python -I workflows/tools/build.py`; o JavaScript dos Code nodes fica em `src/` e é testado em `tests/workflows/`. Não edite o JSON gerado: edite o modelo ou o `src/` e gere de novo.

Todos os arquivos versionados têm `active: false`. **Publicar/ativar exige autorização expressa do usuário.**

Publicados no n8n local (autorização do usuário em 2026-12-18): `GPTM | CORE | GPTMAKER | CLIENTE` e `GPTM | CORE | ERROS | TRATAMENTO`. **Importar um workflow publicado o despublica** (confirmado em 2026-12-19: depois de importar a versão nova do cliente, a chamada por ID respondeu "Workflow is not active"): só importe um workflow publicado junto com a autorização para publicar a versão nova, ou importe e publique de volta a versão publicada (commit no RUNBOOK). Os workflows de teste nunca são publicados.

## GPTM | CORE | GPTMAKER | CLIENTE (`gptmCoreGptmCli1`)
Cliente único da API do GPT Maker para os demais workflows. Leitura (GET) e dois tipos de escrita: a conversa com o agente analista (D-053) e a execução de uma ação gravada em `external_actions` (D-056). A versão publicada no n8n local (desde 2026-12-19, autorização do usuário) só tem a conversa do analista; a escrita por ação vale depois de publicar a versão nova (exige autorização).

| Item | Descrição |
|---|---|
| Gatilho | Execute Workflow Trigger (dados repassados como vieram). Uma requisição por chamada |
| Entradas | `workspace_id` (obrigatório), `method` (`GET`, ou `POST` só para a conversa do analista), `path` (começa com `/v2/`, sem `{}`, `//`, `..`, `?`, `@`), `query` (objeto de valores simples; com `paginate`, sem `page`/`pageSize`), `paginate`, `stop_when` (`{field, at_or_below}`: para na página que alcança o valor, em lista decrescente), `max_empty_pages` (1–5, padrão 1), `page_size` (1–100, padrão 100), `max_pages` (1–1000, padrão 50), `timeout_ms` (1000–120000, padrão 30000), `return_errors`, `body` (só na conversa do analista: `contextId`, `prompt`, `chatName`), `action_id` (escrita por ação: substitui `method`, `path`, `body`, `query` e `paginate`, que não podem ser enviados) |
| Saída (sucesso) | `{ok: true, workspace_id, status, attempts, envelope, data}`; com paginação, `data` é a lista de todas as páginas e vêm também `count`, `pages_read`, `truncated` |
| Saída (falha) | Com `return_errors: true`: `{ok: false, error_class, error_code, error, status}`. Sem: lança `GPTMAKER_API <transient\|permanent> <código> <status> ws=<workspace>: <mensagem>`. A mensagem é só o campo `error`/`message` da API, mascarada e truncada, nunca o corpo inteiro |
| Efeitos externos | Leituras: nenhum, idempotente. Conversa do analista (`POST /v2/agent/{agentId}/conversation`, e `/add-message` para guardar antes uma parte do texto, D-077): só se o agente estiver em `agents` com `role = 'analyst'` naquele workspace, com `contextId` `gptm-analyst-` + 20 hex, `body` só com `contextId`/`prompt` (até 4.196 caracteres: acima disso o GPT Maker cortaria o fim sem avisar)/`chatName` (na parte, `role` = `user` no lugar de `chatName`), sem query nem paginação; cria um chat sintético e consome créditos no workspace de análise. Escrita por ação (`action_id` + `claim_token`): a consulta ao cadastro marca a ação `executing → sending` de forma atômica (mesmo workspace, cliente ativo, trava válida, no prazo, token da reivindicação atual), então só uma chamada envia; método, caminho e body vêm dessa linha. Alerta só pelo `alerts.channel_id` do cliente, para um telefone da lista do modo **vigente na hora do envio** (sombra: `shadow_recipients` e prefixo obrigatório; fora dela: `recipients`), body só `phone`/`message`; mensagem a chat só com aprovação humana (não `policy:`), a um chat do próprio workspace em `chats`, body só `message`. Outros tipos ainda são recusados. Qualquer outro POST, PUT ou DELETE é recusado (`write_not_allowed`/`invalid_input`/`action_not_ready`) antes do HTTP |
| Isolamento | O `workspace_id` precisa estar em `tenants` com status `active`; a credencial vem de `tenant_configs.config.gptmaker.credential_key` e o node HTTP só envia a credencial a `https://api.gptmaker.ai`, sem seguir redirecionamentos |
| Erros | 4xx, `success:false` e corpo só com `{error}` → permanente, sem nova tentativa. 5xx, 429, timeout e falha de rede → transitório; nova tentativa só em GET, até 3 tentativas (espera 2 s e 4 s). Escritas (conversa do analista e ações) nunca são repetidas pelo cliente |
| Paginação | `page`/`pageSize` até a página vazia; para no `max_pages` e marca `truncated: true`. Para volumes grandes, pagine no chamador com `paginate: false` |
| Dados de execução | Não guarda execuções, nem as com erro (`saveDataSuccessExecution` e `saveDataErrorExecution: none`), para não reter dados pessoais no n8n |

Novo cliente com outra credencial: criar a credencial no n8n, acrescentar a chave ao fim de `KNOWN_CREDENTIALS` (`src/gptmaker-client.js`), aumentar `numberOutputs` do node "Escolher credencial" e ligar a nova saída a cópias do switch "Leitura ou escrita" e dos dois nodes HTTP (GET e POST) com a nova credencial (D-044). O teste unitário confere que lista, saídas e nodes HTTP batem.

## GPTM | CORE | ERROS | TRATAMENTO (`gptmCoreErrosTrt`)
| Item | Descrição |
|---|---|
| Gatilhos | Error Trigger (configurado como Error Workflow dos demais) e Execute Workflow Trigger (para fluxos que tratam o erro no próprio caminho e querem registrá-lo), com o mesmo formato de evento |
| Saída | Linha em `processing_failures` (`workflow`, `node`, `error_class`, `error_message`, `input_ref = execution:<id>`, `workspace_id`), devolve o `id` |
| Cliente | `workspace_id` vem do campo do evento ou do `ws=` da mensagem; só é gravado se existir em `tenants` (senão NULL) |
| Classificação | Mensagem `GPTMAKER_API <classe>` usa a classe informada; senão, timeout/ECONNRESET/429/5xx → transitório, resto → permanente |
| LGPD | E-mails viram `[email]` e sequências de 8+ dígitos viram `[telefone]` antes de gravar |
| Dados de execução | Execuções bem-sucedidas não são guardadas (o evento chega sem máscara). As com erro são guardadas, porque são o único registro de uma falha do próprio tratamento (ex.: Postgres fora) |
| Disparo automático | Confirmado por teste com o tratamento publicado: falha do cliente chamado por ID gravou `workflow = GPTM \| CORE \| GPTMAKER \| CLIENTE`, nó `Montar resultado`, cliente associado. Uma falha que passa por subworkflow gera um registro do subworkflow e outro do chamador (causa única, dois `input_ref`) |
| Limitação | Pelo CLI, o Error Workflow do workflow **chamador** falha no n8n 3.6.6 ("Transaction is not started yet", SQLite do n8n). O do subworkflow funciona. Conferir o do chamador na primeira automação com gatilho real |

## GPTM | CORE | SINCRONIZACAO | WORKSPACE (`gptmCoreSyncWs01`)
Sincroniza um cliente a partir da API (D-048). Não publicado.

| Item | Descrição |
|---|---|
| Gatilho | Execute Workflow Trigger. Entrada: `{workspace_id}` (um por chamada). Pega a trava do cliente (`sync_locks`, 55 min); se outra execução está com ela devolve `skipped: locked`; cliente inativo → `skipped: tenant_not_active` |
| Leituras | Pelo cliente CORE publicado (por ID), casando pedido e resposta pela referência (`ref`): agentes, canais, atendimentos, chats; depois mensagens dos chats com atividade nova, em lotes de 25 chats (`sync.message_batch_size`), cada lote gravado e marcado |
| Gravações | `gptm_intel`: `agents` (sem mudar `role`), `channels`, `contacts`, `interactions`, `chats`, `messages` (com o tipo da notificação), `attendants` (nome de quem atende), `sync_watermarks`. **A versão ativa ainda não grava o tipo nem o nome** (D-078; falta republicar). SQL em `sql/`, em lote (`jsonb_to_recordset`) |
| Idempotência | `INSERT … ON CONFLICT`; duplicatas do mesmo lote removidas antes; `last_message_at` e marcas d'água nunca retrocedem nem passam de agora (data futura é ignorada); campo nulo vindo da API não apaga valor conhecido; caractere NUL removido |
| Incremental | 1ª execução: 90 dias (`sync.initial_import_days`). Depois: chats até a marca d'água − 5 min; atendimentos 72 h para trás e os `RUNNING`/`WAITING` (até 30 dias); mensagens de chats com `messages_synced_at < last_message_at` (até 500 por execução, mais recentes primeiro); chat novo lê até `sequence` 1, chat conhecido até a última mensagem gravada − 5 min. Chat só é marcado como sincronizado se a leitura chegou a esse ponto; parar antes (páginas vazias) é `incomplete_history` |
| Erros | Leitura com falha ou truncada não avança a marca do recurso; chat com falha (leitura ou gravação do lote) espera 1 h, 2 h, 4 h… até 24 h antes de nova tentativa; cada falha vai para `processing_failures` com o cliente e referência estável `sync:<recurso>[:chat#<hash>]`, sem o ID do chat (chama `GPTM \| CORE \| ERROS \| TRATAMENTO`) |
| Saída | Resumo sem dados pessoais: lidos, gravados, chats com mensagens buscadas, marcas, quantidade e códigos de falha |
| Dados de execução | Não guarda execuções (`saveDataSuccessExecution`/`saveDataErrorExecution: none`); tempo-limite 50 min |
| Efeitos externos | Nenhum (só GET no GPT Maker) |
| Sintético | `chats.is_synthetic` quando o `contextId` começa com `gptm-` ou o agente tem papel `analyst`/`lab` (D-049) |

## GPTM | CORE | SINCRONIZACAO | API (`gptmCoreSyncApi1`)
Agendador: a cada hora, lê `tenants` ativos e chama `… | WORKSPACE` para cada um (falha de um cliente não para os outros e é registrada em `processing_failures`; tempo-limite 55 min; não guarda execuções). **Ativo no n8n local desde 2026-12-19** (autorizado pelo usuário), junto com `… | WORKSPACE` publicado. Primeira execução agendada em hora cheia (minuto 0, segundo 22 UTC). Para parar: `n8n unpublish:workflow --id=gptmCoreSyncApi1` (ver RUNBOOK).

## GPTM | CORE | INGESTAO | WEBHOOK (`gptmCoreIngWbh01`)
| Item | Descrição |
|---|---|
| Gatilho | Webhook `POST /webhook/5b1a0000-aaaa-4bbb-8ccc-000000000001/gptm/{segredo}/{evento}` (o n8n 3.6.6 prefixa caminhos com parâmetro pelo `webhookId` do node; confirmado por teste em 2026-12-21) (uma URL por evento: `onNewMessage`, `onLackKnowLedge`, `onTransfer`, `onFirstInteraction`, `onStartInteraction`, `onFinishInteraction`) e, para testes, Execute Workflow Trigger com `{secret, event, body, headers}` |
| Cliente | Pelo sha256 do segredo comparado a `tenants.webhook_secret_hash` (cliente ativo); nunca pelo payload |
| Validação | Agente (`agentId`/`assistantId`) precisa estar em `agents` do cliente; `workspaceId`, se vier, precisa ser o do cliente; corpo precisa ser objeto JSON até 512 KB. Contrato é hipótese (sem amostra real) |
| Gravação | `inbound_events` (bruto, cabeçalhos por lista permitida, NUL e caracteres inválidos limpos); rejeitados também são guardados (`status = rejected`) para estudar o contrato |
| Idempotência | `UNIQUE (workspace_id, dedupe_key)`: `msg:<messageId>`, `<evento>:<interactionId>` ou `<evento>:h:<sha256 do corpo>` (transferência e falta de conhecimento não têm ID); entrega repetida só soma `duplicates` |
| Resposta | 200 aceito ou repetido; 404 sem cliente ou evento fora da lista (não revela se o segredo existe); 403 agente/workspace de outro cliente; 400 contrato inválido |
| Erros | Recusa sem cliente vai para `processing_failures` no máximo uma vez por hora por motivo, sem o segredo; falha do banco → 500 (o remetente pode reenviar; a deduplicação protege) |
| Dados de execução | Não guarda execuções; tempo-limite 30 s |
| Efeitos externos | Nenhum |
| Estado | **Publicado** no n8n local (autorizado em 2026-12-21, 2.8); endereço público só enquanto o túnel restrito estiver no ar (RUNBOOK) |

## GPTM | CORE | INGESTAO | NORMALIZACAO (`gptmCoreNormal01`)
| Item | Descrição |
|---|---|
| Gatilho | A cada minuto (e Execute Workflow Trigger para testes). A ingestão não chama a normalização: a varredura é o único caminho |
| Lote | Até 200 eventos `pending`/`retry` vencidos ou presos há mais de 5 min (`FOR UPDATE SKIP LOCKED`); antes, encerra como `failed` os presos com 10 tentativas |
| Normalização | `onNewMessage` → `messages` (`source = webhook`, com `from_ad`/`referral`; chat achado por `chat_id` ou `context_id` = `contextId`; mensagem interna do agente é processada sem gravar, D-065); eventos de atendimento → `interaction_events` (sem nome, telefone, e-mail) e `interactions` (status só avança RUNNING → WAITING → RESOLVED); `onLackKnowLedge` fica só bruto (automação 9) |
| Gravação | Um statement por evento: evento recusado pelo banco não derruba os outros; volta à fila com espera |
| Idempotência | Reprocessar não duplica (`ON CONFLICT`); valores da API prevalecem, exceto `from_ad`/`referral` |
| Esperas | Mensagem de chat ainda não sincronizado e evento recusado pelo banco: 5 min, 10, 20… até 2 h; `failed` após 10 tentativas. Falha de contrato: `failed` na hora (reprocessável) |
| Erros | Falha de gravação registrada em `processing_failures` (mascarada) |
| Dados de execução | Não guarda execuções; tempo-limite 4 min |
| Estado | **Ativo** no n8n local (autorizado em 2026-12-21, 2.8) |

## GPTM | CORE | ANALISTA | CHAMADA (`gptmCoreAnaCha01`)
Uma análise de um job (D-053). **Não é publicado**: o EXECUTOR o embute no build (Execute Workflow com origem "parâmetro"), então não depende de publicação.

| Item | Descrição |
|---|---|
| Entrada | Um job: `job_id`, `workspace_id`, `job_type` (tarefa), `prompt_version`, `analysis_workspace_id`, `analyst_agent_id`, `model`, `messages` e `task_rules` (de `analysis-subjects.sql`; em `voc`, só as mensagens depois da última análise pronta, com 3 dias de contexto, D-079; em `churn`, só os últimos 30 dias, D-080; nas tarefas `intent`, `crm_extract` e `recovery_draft`, só as mensagens depois da última oportunidade fechada da conversa, D-073) |
| Pedido | Prompt = instrução versionada (`workflows/prompts/<tarefa>/vN.md`) + transcrição JSON com IDs curtos (`m1`, `m2`…; os IDs reais não vão ao modelo) e o dia de cada mensagem (`date`, fuso do Brasil), mais os campos das regras do cliente que o schema pede (`x-context`, até 8.000 caracteres), até 2.000 caracteres por mensagem. Se tudo não couber em 4.000 caracteres, a conversa (e os dados do cliente, se preciso) vai antes em partes de até 3.900, guardadas com `add-message` no mesmo contexto, e o pedido só aponta para elas (D-077). Até 12 partes, cerca de 46 mil caracteres; acima disso saem as mensagens mais antigas e o analista é avisado. Parte que não foi guardada anula a análise; `contextId` `gptm-analyst-` + 20 hex novo por chamada; chamada pelo cliente CORE com `return_errors` |
| Validação | Mensagem não vazia; JSON (aceita cerca ```` ```json ```` e texto em volta); schema da versão (`vN.schema.json`, só chaves próprias: nomes como `constructor` não passam); toda evidência com ID da transcrição e trecho literal de pelo menos 3 caracteres (espaços, aspas e caixa ignorados). Evidência inválida na raiz ou num objeto fora de lista invalida a resposta; itens de listas com evidência ausente, vazia ou inexistente são descartados (`dropped_items`). Com `x-evidence-role` no schema, evidência de outro papel é ignorada. IDs curtos trocados pelos reais e trechos gravados com e-mail/telefone mascarados |
| Nova tentativa | Mensagem vazia, JSON ou schema inválido, evidência inexistente → **uma** nova chamada com outro `contextId`; persistindo → `failed` sem saída. `success:false` repetido (crédito, indisponibilidade) e falha transitória (5xx, timeout) → `retry` (a fila espera); permanente (4xx, agente não analista, cliente sem credencial) → `failed` |
| Sem chamada | Tarefa desligada depois de agendada ou conversa sem texto do cliente → `skipped`; configuração do analista ausente, workspace de análise não permitido (nem o próprio nem `tenants.analysis_host`) ou prompt inexistente → `failed` |
| Saída | `{job_id, outcome, error, valid_context_id, output, runs}`; `runs` tem uma linha por chamada para `analyst_runs` (erros mascarados) |
| Efeitos externos | Só a conversa com o analista (chat sintético no workspace de análise) |

## GPTM | CORE | ANALISTA | EXECUTOR (`gptmCoreAnaExe01`)
Fila de análises (D-037, D-040). **Não ativado** (exige autorização). Sem tarefas configuradas em `tenant_configs.config.analysis.tasks`, não agenda nada.

| Item | Descrição |
|---|---|
| Gatilho | A cada minuto (e "Entrada de teste" para os testes) |
| Agendamento | `analysis-schedule.sql`: para cada cliente ativo e cada tarefa `{"<tarefa>": {"trigger": "conversation_idle" \| "conversation_daily" \| "interaction_finished" \| "opportunity_open" \| "agent_changed", "prompt_version": "vN", "enabled": true}}`. Conversa: `due_at` = última mensagem do cliente + `idle_minutes` (padrão 15; a tarefa pode ter o seu, de 1 a 1440, D-080), reprogramado a cada mensagem nova do cliente; conversa por dia (D-079): às 02h00 do dia seguinte à primeira mensagem nova, sem reprogramar; fim de atendimento: uma vez, assim que a sincronização leu a conversa até o fim, e um por vez em cada conversa (D-076); oportunidade aberta (D-074): na hora, uma vez por mensagem nova do cliente que o radar já analisou; agente que mudou (D-082): na hora, uma vez por versão dos textos guardados em `agent_snapshots`, sem limite de idade. Só mensagens/atendimentos das últimas `max_message_age_hours` (padrão 48; a tarefa pode ter a sua, até 2160, para ler o histórico), de agentes `analyzed`, fora de chats sintéticos, tipos e prefixos excluídos. Não reagenda o que um job já cobre (`covered_until`) |
| Limites | Node "Parametros" lê `EXECUTOR_LIMITS` de `src/analyst.js`: lote 3, no máximo 3 análises simultâneas no total, 5 tentativas, 200 mensagens por assunto |
| Presos | `analysis-expire.sql`: job em execução com a trava vencida e sem tentativas vira `failed` e vai para o registro de falhas |
| Fila | `analysis-claim.sql`: só clientes ativos; `FOR UPDATE SKIP LOCKED` (execuções sobrepostas nunca pegam o mesmo job); teto global descontando os jobs em execução, com trava consultiva para reivindicações simultâneas; trava do job 15 min; job preso volta depois da trava |
| Análise | Busca configuração e as 200 mensagens mais recentes do assunto (atendimento: janela do início ao fim, ±1 min) e chama a CHAMADA **um job por vez**, gravando cada resultado logo depois (se a execução parar no meio, as análises já feitas ficam gravadas) |
| Gravação | `analysis-finish.sql`: grava `analyst_runs` (idempotente por `context_id`) e fecha o job: `done` (com `result_run_id`), `skipped`, `failed`, ou `retry` → o job fecha como `skipped` e um novo entra na fila com espera 5 min → 2 h, herdando as tentativas (se já houver pendente mais novo, não cria outro). Só fecha jobs em execução |
| Falhas | Jobs que falharam de vez vão para `processing_failures` pelo tratamento de erros (por ID), com o cliente e sem texto de conversa |
| Dados de execução | Não guarda execuções; tempo-limite 660 s |

Prompts: ver [`workflows/prompts/README.md`](../prompts/README.md). O `build.py` embute o registro de prompts nos Code nodes (`@@prompts@@`).

## GPTM | CORE | SAIDA | ALERTA (`gptmCoreSaiAle01`)
Pedido de alerta interno → ações em `external_actions` (D-056). Não envia nada: quem envia é o `ACAO | EXECUTOR`. Subworkflow; chamado por ID depois de publicado, ou embutido.

| Item | Descrição |
|---|---|
| Entradas | Um item por alerta: `workspace_id`, `source` (`a-z0-9_:.-`, até 60, ex. `a14:anomalia`), `dedup_key` (até 100: o mesmo alerta nunca sai duas vezes), `text` (até 3000) |
| Destinatários | Modo sombra (`shadow_mode` diferente de `false`): só `alerts.shadow_recipients`, com o prefixo `[GPTM \| MODO SOMBRA]`; fora dele, `alerts.recipients`. Telefones só dígitos (10–15), sem repetição. Uma ação por destinatário, chave `alert:<source>:<dedup_key>:<pseudônimo do telefone>` (FNV-1a de 8 hex; o telefone fica só no `payload`) |
| Política | Alerta nasce `approved` pela política (`approved_by = 'policy:alert'`), vence em 2 h; acima de `alerts.max_per_hour` (padrão 20) por cliente nasce `suppressed` e fica com a chave: para repetir um alerta periódico, ponha o período no `dedup_key` (ex. `a14:anomalia:2026-12-21`) |
| Saída | Um item por pedido, na ordem: `{ok: true, shadow_mode, created, duplicate, suppressed, action_ids}` ou `{ok: false, error_code, error}` (`invalid_input`, `config_missing`, `config_invalid`, `no_recipients`, `provider_not_supported`, `tenant_not_active`). Recusa não é registrada como falha: quem chama decide |
| Provedor | Só `alerts.provider = 'gptmaker'` (canal WhatsApp não oficial, `start-conversation`). WAHA fica para quando for preciso |

## GPTM | CORE | ACAO | EXECUTOR (`gptmCoreAcaExe01`)
Executa ações aprovadas **uma única vez** (D-047, D-056). Ativo no n8n local desde 2026-12-29 (autorizado).

| Item | Descrição |
|---|---|
| Gatilho | A cada minuto (e "Entrada de teste") |
| Antes de reivindicar | `action-expire.sql`: `sending` com a trava vencida (envio começou) → `uncertain` (registrada; nunca repetida sozinha); `executing` com a trava vencida (nunca chegou a enviar) → volta para `approved`, até 3 tentativas, depois `failed`; pendente ou aprovada fora do prazo → `expired`; com `cancel_if_customer_after` e mensagem mais nova do cliente no banco, ou para quem pediu para não ser contatado → `cancelled` (D-075) |
| Fila | `action-claim.sql`: até `ACTION_LIMITS.batch` (5) ações `approved`, no prazo, de clientes ativos; `FOR UPDATE SKIP LOCKED`; trava 10 min e `claim_token` novo. "Entrada de teste" aceita `only_workspace` (os testes nunca tocam ações de outros clientes) |
| Conferência | Ação com `cancel_if_customer_after`: lê as 100 mensagens mais novas da conversa na API antes de enviar. Cliente escreveu depois → `cancelled`, sem envio. Leitura com erro, vazia ou estranha → não envia: volta para a fila quando a trava vence (até 3 vezes) e registra `not_checked` |
| Execução | Uma por vez: chama o cliente CORE por ID com `action_id` e `claim_token` (o pedido vem do banco), grava o desfecho logo depois (`action-finish.sql`: fecha `executing`/`sending`, e também `uncertain` por trava vencida se o resultado chegar depois; senão devolve `not_recorded`, registrado como falha) |
| Desfecho | Sucesso → `executed` (resposta resumida: status e IDs, sem dados pessoais). Recusa antes do HTTP ou pelo serviço (4xx incluindo 429, `success:false`) → `failed`. Timeout, 5xx, falha de rede ou erro do subworkflow → `uncertain`: pode ter acontecido, uma pessoa confere (RUNBOOK) |
| Falhas | `failed` e `uncertain` vão para `processing_failures` pelo tratamento de erros, com o cliente e mascarados |
| Dados de execução | Não guarda execuções; tempo-limite 600 s |

Páginas públicas sem rede: `GPTM | CORE | TESTES | WEB FALSO` (`gptmTestWebFals1`) entra no lugar dos nodes HTTP que leem `web_url` (`@@include-web-falso:…@@`; usado no teste da automação 9).

Teste da conferência sem rede: `GPTM | CORE | TESTES | CONFERENCIA` (`gptmTestConfer01`) roda o EXECUTOR versionado com o cliente da API trocado pelo `CLIENTE FALSO` no build (`@@include-cliente-falso:…@@`; o build recusa o arquivo se sobrar alguma chamada ao cliente real).

Decisões humanas (aprovar/rejeitar) entram por `action-decide.sql`, com código de conferência = 8 primeiros caracteres do `payload_hash`; duas decisões para a mesma ação: vale a rejeição; responsável `policy:…` é recusado (e o banco só aceita `policy:` em alerta). O responsável é texto informado por quem edita a planilha, não uma identidade autenticada (D-058). A leitura da planilha é o `APROVACAO | LEITURA`, abaixo.

## GPTM | CORE | SAIDA | SHEETS (`gptmCoreSaiShe01`)
Lê ou grava uma aba da planilha do cliente (D-070). Subworkflow de um item por execução; embutido em quem usa. Testado com o Google real em 2026-12-30.

| Item | Descrição |
|---|---|
| Entradas | `workspace_id`, `tab` (`approvals`, `credits`, `identity`, `opportunities`, `crm` ou `recovery`), `mode` (`read`/`write`), `rows` (até 500, com a coluna-chave), `delete_keys`, `delete_duplicates`, `insert_only` (colunas que não mudam depois de criadas) |
| Planilha | Sempre `sheets.spreadsheet_id` da configuração do cliente; quem chama não escolhe. O id não sai no resultado |
| Abas e colunas | `SHEET_TABS` em `src/sheets.js`. A aba é criada na primeira gravação, com cabeçalho, lista de opções e aviso ao editar coluna do sistema. É achada pelo `sheetId` fixo ou pelo título; a coluna, pelo cabeçalho (pode mudar de lugar) |
| Idempotência | Toda gravação relê a aba e envia só a diferença, num único `spreadsheets.batchUpdate` (tudo ou nada, documentado). Repetir não duplica; resposta perdida se resolve na próxima leitura |
| Colunas de pessoa | `Decisão`, `Responsável` e `Observação` nunca são preenchidas pelo sistema (só a decisão pode ser limpa) |
| Efeitos externos | `GET` e `POST` em `https://sheets.googleapis.com`, sem retry automático, tempo-limite 30 s |
| Saída | `{ok, created_tab, appended, updated, deleted, rows}` ou `{ok: false, error_class, error_code, error}` |

## GPTM | CORE | APROVACAO | LEITURA (`gptmCoreAprLei01`)
Mantém a aba "Aprovações" igual ao banco e aplica as decisões das pessoas (D-009, D-070). Ativo no n8n local desde 2026-12-30 (autorizado).

| Item | Descrição |
|---|---|
| Gatilho | A cada 5 minutos e "Entrada de teste" (`only_workspace`) |
| Fila | `approval-queue.sql`: ações que exigem aprovação, em aberto ou encerradas há até 30 dias; depois a linha sai da planilha |
| Decisão válida | `Decisão` = `APROVAR` ou `REJEITAR`, `Responsável` preenchido, e a linha inteira (código, tipo, destino, conteúdo, datas) igual à do banco. Quem aprova vê a mensagem inteira; o envio usa sempre o pedido do banco |
| Linha alterada ou repetida | Não decide nada: é restaurada, a decisão é limpa e o `Aviso` pede nova decisão |
| Uma vez só | `action-decide.sql` só muda ação pendente e no prazo; leitura repetida não decide de novo |
| Falhas | Google fora do ar, credencial vencida, cabeçalho estragado ou cliente com pedido e sem planilha → `processing_failures`, a mesma falha no máximo uma vez por hora |
| Dados pessoais | A aba mostra nome do contato, 4 últimos dígitos e o texto da mensagem |

Teste sem Google: `GPTM | CORE | TESTES | PLANILHA` (`gptmTestPlanil01`) roda o workflow versionado com os nodes HTTP trocados pelo `GOOGLE FALSO` no build (`@@include-google-falso:…@@`); `tests/workflows/sheets.test.mjs`; `tests/db/test_sheets.py`. Com o Google real: `GPTM | CORE | TESTES | PLANILHA REAL` (`gptmTestPlanRea1`), que escreve linhas fictícias na planilha do sandbox e as remove no fim; também grava a linha real da semana em "Créditos".

## GPTM | CORE | PLANILHA | CRIAR (`gptmCorePlaCri01`)
Manual, uma vez por cliente: cria a planilha vazia do cliente ativo mais antigo sem `sheets.spreadsheet_id`, na conta Google da credencial. Sem retry (repetir criaria outra). Não grava a configuração: o id entra numa versão nova de `tenant_configs`.

## GPTM | CORE | MANUTENCAO | RETENCAO (`gptmCoreRetenc01`)
Retenção de dados pessoais de 12 meses (D-010, D-059). **Ativo desde 2026-12-22** (autorizado pelo usuário); apaga dados.

| Item | Descrição |
|---|---|
| Gatilho | A cada hora, no minuto 17 (e "Entrada de teste": `only_workspace`, `dry_run` e, só com escopo, `batch`) |
| Prévia | `dry_run: true` → `retention-preview.sql`: quanto passou do prazo por tabela e quantos itens abertos; não muda nada |
| Expurgo | `retention-purge.sql` em rodadas de até 10.000 linhas por tabela (`FOR UPDATE SKIP LOCKED`), até 10 rodadas; o resto fica para a hora seguinte. Apaga o conteúdo e mantém a linha; anonimiza contato sem atividade há 12 meses (nome, telefone, e-mail) e apaga o `contextId` de evento de atendimento antigo (D-061); apaga o nome de atendente que não atende há 12 meses (D-078) e valor e trecho dos sinais de oportunidade (D-073) e resumo e trecho das falas de clientes (D-079) e o texto das perguntas sem resposta (D-083; **a versão ativa ainda não faz isso**, falta republicar); nunca menos de 12 meses (SQL); não toca evento na fila nem ação em andamento |
| Troca do id de chats | `retention-chats.sql`, logo após cada rodada do expurgo (até 500 chats): `<canal>-<telefone>` → `<canal>-anon-<código>` em `chats`, `messages`, `interactions`, `analysis_jobs` e, por chave estrangeira, `opportunities`, só em chats sem atividade há 12 meses (D-064) |
| Registro | `retention-log.sql`: contagens em `maintenance_runs` quando houve expurgo ou sobrou trabalho |
| Avisos | Itens abertos além do prazo → uma falha permanente por dia (03 h UTC) no tratamento de erros, só com contagens |
| Idempotência | Repetir não faz nada (só pega o que ainda tem conteúdo); trigger impede regravar texto expurgado |
| Dados de execução | Não guarda execuções; tempo-limite 900 s |

## Workflows de teste (executados pelo CLI, nunca publicados)
| Workflow | O que testa |
|---|---|
| `GPTM \| CORE \| TESTES \| CLIENTE GPTMAKER` (`gptmTestGptmCli1`) | 8 casos contra o sandbox, só leituras: três envelopes, paginação até página vazia, limite de páginas, caminho inválido, cliente não cadastrado, 404, erro lançado |
| `GPTM \| CORE \| TESTES \| PARTES` (`gptmTestPartes01`) | 5 verificações do `ANALISTA \| CHAMADA` com o `CLIENTE FALSO`: atendimento longo em partes na ordem e no mesmo contexto, limite de tamanho, evidência da primeira e da última mensagem, parte que falha anula a resposta. Sem chamada externa |
| `GPTM \| CORE \| TESTES \| SINCRONIZACAO` (`gptmTestSync0001`) | Sincroniza o sandbox duas vezes (subworkflow embutido) e confere contagens, marcação de sintético, mensagens em lotes com todos os chats concluídos, que a 2ª execução não duplica e para na marca d'água, e que a trava foi liberada |
| `GPTM \| CORE \| TESTES \| INGESTAO` (`gptmTestIngest01`) | Cria dois clientes fictícios, envia as fixtures de `tests/fixtures/webhooks/` e casos ruins (segredo errado, evento fora da lista, agente e workspace de outro cliente, sem agente, repetidos, fora de ordem, evento venenoso), normaliza, reprocessa tudo e confere; apaga tudo no fim |
| `GPTM \| CORE \| TESTES \| FALHA PROPOSITAL` (`gptmTestFalhaPr1`) | Chama o cliente **publicado** pelo ID com um agente inexistente; a execução falha de propósito e o tratamento de erros deve gravar a falha (conferir em `processing_failures` e apagar o registro) |
| `GPTM \| CORE \| TESTES \| ANALISTA` (`gptmTestAnalis01`) | Sem HTTP: cliente fictício cujo analista fica num workspace sem credencial; agenda (conversa vencida, em espera, sem texto, sintética, só do agente; fim de atendimento com prompt inexistente), roda o EXECUTOR três vezes e confere desfechos, `analyst_runs`, falhas registradas sem texto, idempotência e reprogramação por mensagem nova; apaga tudo no fim |
| `GPTM \| CORE \| TESTES \| ANALISTA REAL` (`gptmTestAnaReal1`) | **Chama o analista real do sandbox** (cria chat sintético, consome créditos; exige autorização e o cliente publicado com a conversa do analista): conversa fictícia → job `done`, saída válida com evidências que apontam para as mensagens |
| `GPTM \| CORE \| TESTES \| ACOES` (`gptmTestAcoes001`) | Sem HTTP: cliente fictício sem credencial; pede alertas (válido, sem configuração, fonte inválida, repetido), roda o EXECUTOR duas vezes com ações pendente, vencida e presa e confere: modo sombra, deduplicação, recusa antes do HTTP → `failed`, presa → `uncertain`, pendente intocada, falhas registradas sem telefone, nada repetido; apaga tudo no fim |
| `GPTM \| CORE \| TESTES \| RETENCAO` (`gptmTestRetenc01`) | Dois clientes fictícios com dados de 13 e 11 meses; prévia (não apaga), expurgo do escopo com lote 1 (duas rodadas), conteúdo antigo apagado e recente mantido, evento na fila intocado, contato sem atividade anonimizado e ativo mantido, `contextId` do chat intacto, outro cliente intacto, 2ª execução sem efeito, registro em `maintenance_runs`; apaga tudo no fim |
| `GPTM \| CORE \| TESTES \| ERROS` (`gptmTestErrosTr1`) | Dois eventos de erro fictícios → registros classificados, mascarados, com cliente conhecido associado e desconhecido como NULL → apaga os registros de teste |

O `build.py` gera os workflows em memória até estabilizar, então o JSON embutido nos testes é sempre o da versão atual. Os testes chamam os subworkflows passando o JSON gerado (Execute Workflow com origem "parâmetro"), porque o n8n 3.6.6 só executa por ID um subworkflow publicado.

## Comandos
```powershell
python -I workflows/tools/build.py
```
```powershell
python -I workflows/tools/n8n.py import workflows/core/gptm-core-erros-tratamento.json workflows/core/gptm-core-gptmaker-cliente.json workflows/core/gptm-core-testes-cliente-gptmaker.json workflows/core/gptm-core-testes-erros.json workflows/core/gptm-core-testes-falha-proposital.json workflows/core/gptm-core-sincronizacao-workspace.json workflows/core/gptm-core-sincronizacao-api.json workflows/core/gptm-core-testes-sincronizacao.json workflows/core/gptm-core-ingestao-webhook.json workflows/core/gptm-core-ingestao-normalizacao.json workflows/core/gptm-core-testes-ingestao.json workflows/core/gptm-core-analista-chamada.json workflows/core/gptm-core-analista-executor.json workflows/core/gptm-core-testes-analista.json workflows/core/gptm-core-testes-analista-real.json workflows/core/gptm-core-saida-alerta.json workflows/core/gptm-core-acao-executor.json workflows/core/gptm-core-testes-acoes.json workflows/core/gptm-core-manutencao-retencao.json workflows/core/gptm-core-testes-retencao.json
```
A lista acima inclui o cliente e o tratamento de erros, que estão publicados: importá-los os despublica (ver acima).
```powershell
python -I workflows/tools/n8n.py run gptmTestIngest01
```
```powershell
python -I workflows/tools/n8n.py run gptmTestAnalis01
```
```powershell
python -I workflows/tools/n8n.py run gptmTestAcoes001
```
```powershell
python -I workflows/tools/n8n.py run gptmTestSync0001
```
```powershell
python -I workflows/tools/n8n.py run gptmTestGptmCli1
```
```powershell
python -I workflows/tools/n8n.py run gptmTestErrosTr1
```
```powershell
node --test tests/workflows/
```
