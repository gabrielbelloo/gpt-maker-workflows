# Catálogo da API do GPT Maker

Base: `https://api.gptmaker.ai` · Autenticação: header `Authorization: Bearer <token>` (token em app.gptmaker.ai → developers) — **documentado**.
Fonte: <https://developer.gptmaker.ai/> (lida em 2026-12-16). Leituras confirmadas por teste em 2026-12-17 — ver seção "Confirmado por teste". Estruturas reais (sem valores) em `tests/fixtures/gptmaker/response-shapes-2026-12-17.json`.

Legenda de status: **doc** = documentado · **teste** = confirmado por teste · **pend** = pendente de investigação.

## Node n8n oficial
- Pacote `@gptmaker/n8n-nodes-gptmaker`, community node **verificado** pelo n8n, mantido pela Irrah Tech (doc).
- Versão: 1.0.5 na página n8n.io; 1.0.4 no `package.json` do GitHub; npm não lido (403).
- **Instalado** no n8n local 2.18.4 em 2026-12-17: versão 1.0.5 (npm, integridade `sha512-klk/qDph…`), sem scripts de instalação; carregado sem erros (teste). Carrega também no n8n 3.6.6 (teste, 2026-12-17); operações não exercitadas ainda.
- Operações confirmadas na versão instalada (teste, lidas da descrição do node):
  - `agent`: activate, addMessage, conversation, create, delete, getById, getCreditsSpent, getAll, getSettings, getWebhooks, inactivate, update, updateSettings, updateWebhooks
  - `channel`: create, createInWorkspace, delete, getConfig, getAllByWorkspace, update, updateConfig
  - `chat`: deleteChat, deleteMessage, deleteMessages, editMessage, endHumanSupport, getAll, getMessages, sendMessage, takeOverSupport
  - `intention`: list, create, update, delete · `interaction`: getAllByWorkspace, delete · `training`: create, getAll, update, delete · `workspace`: getAll, getCredits
- **Lacunas do node** em relação à API documentada (usar HTTP Request com a mesma credencial): `POST /v2/channel/{channelId}/start-conversation` (alertas internos) e `GET /v2/interaction/{interactionId}/messages` (automação 4).
- Sem node de gatilho (trigger): eventos chegam por nodes Webhook do próprio n8n (doc, pela listagem).
- Versão mínima do n8n: não declarada (pend).

## Endpoints relevantes às 13 automações

| Recurso | Método e caminho | Status | Uso previsto |
|---|---|---|---|
| Workspaces | `GET /v2/workspaces` | doc | Cadastro de clientes |
| Créditos workspace | `GET /v2/workspace/{workspaceId}/credits` → `credits` (int), `status` (TRIAL/ACTIVE/PAST_DUE/CANCELED) | doc | 14 |
| Créditos agente | `GET /v2/agent/{agentId}/credits-spent?year&month&day` → `total`, `data[]{credits, year, month, day, model}` | doc | 14 |
| Agentes | `GET /v2/workspace/{workspaceId}/agents`, `GET /v2/agent/{agentId}` | doc | 24, cadastro |
| Config. agente | `GET /v2/agent/{agentId}/settings` (inclui `prefferModel`, `enabledHumanTransfer`, `maxDailyMessages`…) | doc | 24, analistas |
| Config. agente (escrita) | `PUT /v2/agent/{agentId}/settings` | doc | Analistas (com autorização) |
| Ações de inatividade | `GET`/`POST`/`PUT`/`DELETE /v2/agent/{agentId}/idle-actions` → `actions[]{seconds, type, instructions}`, `finishAction{seconds}` | doc | 24 e conferência do analista (só `GET`; escrita com autorização) |
| Criar agente | `POST /v2/workspace/{workspaceId}/agents` (name, behavior, communicationType, type, job*) | doc | PoC analista (autorizada) |
| Webhooks agente | `GET`/`PUT /v2/agent/{agentId}/webhooks` (uma URL por evento) | doc | Ingestão (PUT com autorização) |
| Conversa | `POST /v2/agent/{agentId}/conversation` (`contextId`, `prompt`, opcional `callbackUrl`, `chatName`, `phone`…) → `message`, `images`, `audios`, `documents` | doc | Analistas IA, 10 |
| Adicionar contexto | `POST /v2/agent/{agentId}/add-message` (`contextId`, `prompt`, `role` user/assistant) → `{"success": true}` | **teste** (2026-12-30) | Analistas IA: conversa em partes (D-077) |
| Intenções | `GET /v2/agent/{agentId}/intentions` | doc | 24 |
| Treinamentos | `GET /v2/agent/{agentId}/trainings`; `POST` (criar): `{type: "TEXT", text}` → `{success}`, **sem o ID criado** | doc (o `POST` nunca foi chamado) | 9, 24 (POST com aprovação, D-083) |
| Chats | `GET /v2/workspace/{workspaceId}/chats?agentId&page&pageSize&query` | doc | Histórico, 2, 4, 7, 21 |
| Mensagens do chat | `GET /v2/chat/{chatId}/messages?page&pageSize` | doc | Histórico, todas as análises |
| Enviar mensagem | `POST /v2/chat/{chatId}/send-message` (`message`, mídia, `replyMessageId`) → `success`, `messageId`. A documentação (relida em 2026-12-30) não fala da janela de 24 h do WhatsApp oficial nem de como a recusa aparece: **limitação** | doc | 2 (com aprovação) |
| Atendimentos | `GET /v2/workspace/{workspaceId}/interactions?agentId&page&pageSize` → `status` RUNNING/WAITING/RESOLVED, `startAt`, `transferAt`, `resolvedAt`, `chatId` | doc | 4, 18 |
| Mensagens do atendimento | `GET /v2/interaction/{interactionId}/messages` | doc | 4 |
| Canais | `GET /v2/workspace/{workspaceId}/channels`, `GET /v2/channel/{channelId}/config` | doc | Cadastro, tipo de canal |
| Criar canal | `POST /v2/workspace/{workspaceId}/create-channel` (`name`, `type`, `agentId` opcional) | doc | Canal `GPTM \| ALERTAS` (com autorização) |
| Iniciar conversa | `POST /v2/channel/{channelId}/start-conversation` (`phone`, `message`) — "só para canais do tipo WhatsApp não oficial". Canal `Z_API` aceito: 200, `{success: true, messageId}` (teste, 2026-12-29) | doc + teste | Alertas internos |

Tipos de canal (enum): `Z_API`, `WHATSAPP`, `INSTAGRAM`, `CLOUD_API`, `TELEGRAM`, `WIDGET`, `MESSENGER`, `MERCADO_LIVRE`, `TWILIO_SMS` (doc).
Modelos (`prefferModel`) incluem `CLAUDE_5_5_HAIKU`, `CLAUDE_5_5_SONNET`, `CLAUDE_5_5_OPUS`, família GPT, DeepSeek, Sabiá; **sem Gemini** (doc).

## Confirmado por teste (2026-12-17, somente GET, token do workspace do usuário)

| Endpoint | Resultado | Observações |
|---|---|---|
| `GET /v2/workspaces` | 200, lista direta | Campos: id, tenant, tenantOwner, createdAt (epoch ms), name… |
| `GET /v2/workspace/{id}/credits` | 200 | `{"credits": int, "status": "TRIAL"}` — saldo **finito** |
| `GET /v2/workspace/{id}/agents` | 200, `{data:[], count}` | Agente traz `status`, `type`, `behavior`, `job*` |
| `GET /v2/workspace/{id}/channels` | 200, `{data:[], count}` | Traz `type`, `connected`, `agentId`, `disparaAiEnabled`, `send_permission` |
| `GET /v2/agent/{id}/settings` | 200 | Chaves extras não documentadas: `enabledContactFields`, `resumeTransferHumanAI` |
| `GET /v2/agent/{id}/idle-actions` | 200 | Cada `SEND_MESSAGE` disparada manda uma mensagem do agente e gasta 1 crédito, também em chat criado pela API (2026-12-30). Não aparece em `/settings` nem em `/agent/{id}`. `PUT` com `actions: []` e `finishAction` retira as ações e mantém o encerramento (confirmado por teste, 2026-12-30) |
| `GET /v2/agent/{id}/webhooks` | 200 | Objeto com as 8 chaves de evento; todas `null` quando não configuradas |
| `GET /v2/agent/{id}/intentions` | 200, `{data:[], count}` | Aceita `page`/`pageSize`; página vazia ao passar do fim (teste, 2026-12-31). `description` = nome, `instructions` = quando usar, `details`, `fields[]`, `active`, `type`: `WEBHOOK` (chamada HTTP: `url`, `httpMethod`, `headers`, `params`, `requestBody`) ou `INSTRUCTIONS` (observado, não documentado: `url` vazia é normal). Endereço e cabeçalhos podem conter chave de acesso |
| `GET /v2/agent/{id}/trainings` | 200, `{data:[], count}` | Aceita `page`/`pageSize`; página vazia ao passar do fim (teste, 2026-12-31). Tipos observados: só `TEXT`. `WEBSITE`, `VIDEO` e `DOCUMENT` são documentados, mas sem campo com o conteúdo lido (**limitação** para a 9 e a 24) |
| Regras de transferência | — | **Limitação**: a documentação só traz a criação (`POST`), sem leitura; a 24 não as confere |
| `GET /v2/agent/{id}/credits-spent?year&month` | 200 | `{total, data:[{year,month,day,model,credits}]}` — consumo por dia **e por modelo**. Dia em horário de Brasília (inferido por teste, 2026-12-22); `year` obrigatório (400 sem ele); sem consumo → `data: []`; agente inexistente → 400 com corpo vazio |
| `GET /v2/workspace/{id}/chats` | 200, **lista direta** (sem `data`) | `page`/`pageSize` aceitos; página vazia ao passar do fim. Campos extras: `contactId`, `channelId`, `type` (API/WIDGET/Z_API), `conversationType`, `lastMessageMetadata`… |
| `GET /v2/chat/{id}/messages` | 200, lista | `role`: user/assistant/system; `type`: TEXT/NOTIFICATION; `time` epoch ms; `metadata.protocol` |
| `GET /v2/workspace/{id}/interactions` | 200; em 2026-12-18 veio como `{pages, count, pageSize, page, data}` (pageSize padrão 10; antes registrado como lista) | Campos extras: `contactId`, `contactName`, `channelType`, `protocol`, `userLogin`, `categoryName`, `observation`; status observados RUNNING/RESOLVED |
| `GET /v2/interaction/{id}/messages` | 200, lista | Mesma estrutura das mensagens do chat |

Fatos derivados:
- Formato de envelope **varia**: alguns endpoints devolvem `{data, count}`, outros a lista direta. O cliente precisa tratar os dois.
- Datas em **epoch em milissegundos**.
- Chats criados pela API de conversa aparecem com `type = "API"` → filtro natural para excluir chats de analistas e do laboratório.
- `contactId` existe em chats e atendimentos: candidato a chave de identidade (automação 15) — **hipótese** a validar.
- `chat.id` nem sempre tem o formato dos demais IDs (1 de 3 amostras): relação com `contextId` segue **pendente**.
- Latência observada: 94–203 ms por chamada.

Fatos de 2026-12-18 (teste, sandbox):
- **Cada chamada de `/conversation` cria um chat (`type: API`) e um atendimento (`channelType: API`, `RESOLVED`)** no workspace do agente: o benchmark deixou 479 atendimentos.
- Chats vêm em ordem de `time` decrescente e atendimentos em ordem de `startAt` decrescente → leitura incremental até a marca d'água. Sem parâmetros, ambos devolvem 10 itens.
- **ID de chat criado pela API de conversa = `public-api-<agentId>-<contextId>`** (471 de 475 chats do sandbox; 2026-12-18). Não há campo `contextId` no chat; ele é extraído do ID. Atendimentos trazem `chatId` igual ao `id` do chat (479/479).
- **Paginação de mensagens irregular** (2026-12-18): página 1 = mensagens mais novas (em ordem crescente dentro da página); sequências faltantes deixam páginas vazias **no meio** (com `pageSize=1`, um chat de 4 mensagens parou após 2). Sem parâmetros vêm 8–10 mensagens. Sincronização usa `pageSize=100`, tolera 3 páginas vazias seguidas e para ao chegar em `sequence` 1 ou na última mensagem já gravada. Sequência começar em 1: **hipótese** (3/3 chats).
- `GET /v2/workspace/{id}/agents` e `/channels` aceitam `page`/`pageSize` e devolvem página vazia ao passar do fim (2026-12-18).
- O status do atendimento muda (RUNNING → RESOLVED) sem mudar `startAt`: a leitura incremental relê uma janela (72 h) e todo atendimento ainda aberto.
- **Nem chats nem mensagens trazem `fromAd`/`referral`**: origem só pelo webhook `onNewMessage` (hipótese para canais não amostrados).
- Mensagens trazem `userId`/`userName` (remetente humano), base para medir a entrada humana (18).
- **Notificações da conversa dizem o que aconteceu no atendimento** (2026-12-31, teste, não documentado): mensagens `role: system`, `type: NOTIFICATION`, `text` nulo, com `conversationNotificationType` e `protocol` (o do atendimento). Vistos em 21 notificações de 5 conversas: `START_INTERACTION_AGENT` (1 s antes de `startAt`), `TRANSFER_QUEUE` (pedido de pessoa; mesmo horário do webhook `onTransfer`), `START_INTERACTION_HUMAN` (uma pessoa assumiu; traz `userId`/`userName`), `TRANSFER_AGENT` (voltou ao agente), `FINISH_INTERACTION_AGENT` (cerca de 10 min depois de `resolvedAt` no encerramento automático). Outros tipos podem existir: transferência direta entre pessoas não foi vista.
- **`transferAt` do atendimento é a última vez que uma pessoa assumiu**, não o pedido (teste, 2026-12-31): fica nulo quando o agente transfere e ninguém assume, e muda se alguém assumir de novo.
- Webhooks não configurados agora vêm como `""` (antes `null`); tratar ambos como vazio.
- `GET /v2/agent/{id}` com ID inexistente → **404** `{"error": "Agent not found!"}` (teste, pelo cliente CORE).
- Atendimentos paginados com `pageSize=100`: 479 itens em 5 páginas + 1 vazia, sem IDs repetidos entre páginas (teste).

## Escritas testadas (2026-12-17, com autorização)

| Endpoint | Resultado |
|---|---|
| `POST /v2/workspace/{id}/agents` | **HTTP 500** com corpo `{"error": "403 FORBIDDEN \"AGENTS_LIMIT_REACHED\""}` — o plano TRIAL permite 1 agente. Erro de limite chega como 500, não 403 |
| `POST /v2/workspace/{id}/agents` (2026-12-21, captura 2.8) | Sem `jobDescription` → 400 `jobDescription is required` (o node trata como opcional); com os campos `name`, `type`, `communicationType`, `jobName`, `jobDescription`, `behavior` → 500 `{"error":"403 FORBIDDEN \"AGENTS_LIMIT_REACHED\""}`: limite de agentes do plano; nada criado | Confirma o limite de 1 agente do TRIAL |
| `PUT /v2/agent/{id}` (perfil) | 200; devolve o agente atualizado. Agente ficou `ACTIVE` |
| `DELETE /v2/training/{id}` | 200 `{"success": true}` (7 treinamentos do Carlito, com backup local) |
| `PUT /v2/agent/{id}/settings` com todos os campos documentados | 200; troca de `prefferModel` confirmada por GET logo em seguida |
| `POST /v2/agent/{id}/conversation` | 200 `{message, images, audios, documents, success}` — síncrono, 2–13 s; ver limitações abaixo |
| `PUT /v2/channel/{id}` `{"name": ...}` | 200; renomeou o canal `test` para `GPTM \| ALERTAS`. Resposta traz `agentId` (a documentação diz `assistantId`) |
| `PUT /v2/channel/{id}` `{"name": ..., "agentId": null}` | 200; desvinculou o widget do agente (resposta `agentId: null`), canal segue conectado; confirmado por GET (2026-12-18) |
| `POST /v2/workspace/{id}/create-channel` `{"name": "GPTM \| ALERTAS", "type": "WHATSAPP"}` | 200; resposta traz `agentId: null` (a documentação diz `assistantId`), `id`, `type`, `workspace`. Canal criado desconectado; confirmado por GET (2026-12-18) |
| `GET /v2/channel/{id}/qr-code` (canal WHATSAPP recém-criado) | 200 com `{"error": "Instance not found"}` — **hipótese**: a instância do WhatsApp só existe depois que a conexão é iniciada pelo painel |

## Custo por resposta (documentado, <https://developer.gptmaker.ai/billing.md>)
Créditos por resposta do agente: 1 — Claude 5.5 Haiku, GPT-6 Luna, GPT-5.6 Luna, GPT-5 Mini, GPT-4.1 Mini, GPT-4o Mini, LLaMA 3.3, DeepSeek V4 Flash, DeepSeek V3 · 2 — GPT-5.4 Mini · 3 — Qwen 2.5 Max, Sabiá 3.1/3, o4-mini, o3-mini, Claude 4.5 Haiku · 5 — Claude 5.5 Sonnet, GPT-6.1 Sol, GPT-6 Sol, GPT-5.2, DeepSeek V4 Pro, o3, GPT-4o · 7 — GPT-5.6 Terra, GPT-5.4 · 10 — Claude 5/4.6/4.5 Sonnet · 14 — Claude 5.5 Opus, GPT-5.6 Sol, GPT-5.5 · 20 — GPT-4 Turbo · 25 — o1.
Crédito avulso: R$ 0,04–0,06 conforme o plano. Custo de mídia: não documentado. Mapeamento nome↔enum (ex.: "Deepseek V3" = `DEEPSEEK_CHAT`?) é **hipótese**.

## Limitações confirmadas por teste (2026-12-17/18)
- **`contextId` com mais de 52 caracteres falha** na conversa: HTTP **200** com `{"success": false, "error": "Transaction silently rolled back because it has been marked as rollback-only"}`. Até 52 funciona. Usar IDs curtos (ex.: `gptm-analyst-` + 20 hex = 33).
- **`prompt` da conversa é cortado em 4.196 caracteres, sem aviso** (confirmado por teste, 2026-12-30; não documentado): a chamada responde 200 e `success`, mas o fim do texto some. Pedido de 4.186 caracteres guardado inteiro; seis pedidos de 4.207 a 4.381 guardados com exatamente 4.196 (`GET /v2/chat/{id}/messages`). O modelo também recebe o texto cortado: nos cinco em que faltou conteúdo, a resposta diz que a conversa não mostra o final. A contagem é em caracteres, não em bytes. O mesmo corte vale para `add-message`.
- **`POST /v2/agent/{agentId}/add-message` guarda texto no contexto sem gerar resposta e sem gastar crédito** (confirmado por teste, 2026-12-30: 20 chamadas, 0 crédito, cerca de 0,2 s). A conversa seguinte com o mesmo `contextId` enxerga tudo: 12 partes de cerca de 3.800 caracteres, um código em cada uma, 12 de 12 lembrados. Acima de 12 partes não foi testado. Não é idempotente: repetir guarda de novo.
- **HTTP 200 não significa sucesso**: o cliente precisa checar `success` e `message` não vazio.
- **Modelos que devolvem `message` vazio** (`success` verdadeiro, 0 crédito cobrado) em 100% das chamadas: `GPT_5_MINI`, `SABIA_3_1`, `QWEN_2_5_MAX` (36/36). Tratar como indisponíveis via API.
- **Custo cobrado = tabela de `billing.md`** em todos os modelos que responderam (saldo conferido antes e depois de cada modelo).
- Uma chamada de conversa = 1 resposta cobrada; não houve cobrança em chamadas com falha.

## Limitações documentadas ou ausências
- Endpoint de conversa: sem prompt de sistema, sem saída estruturada; resposta em texto livre (limitação).
- Retenção de contexto por `contextId`: implícita, não explícita (pend).
- Paginação: `page`/`pageSize` sem padrão, máximo ou total documentados (pend).
- Listagens de chats e atendimentos: sem filtro por data (limitação documentada).
- Erros documentados: só 400 (`{"error"}`) e 403 (token). 404/429/500 não documentados (pend).
- Limites de taxa: não documentados (pend).
- Janela de 24h / templates do WhatsApp oficial: não documentados (pend; impacta 2).
- `chatId` × `contextId`: o schema de Interaction descreve `chatId` como "Id do chat/contextId" (doc parcial; pend confirmação).

## Inconsistências observadas na documentação
- Página "Adicionar contexto" aponta para `/add-message`.
- n8n.io lista `DEL /v2/channel/{channelId}` (provável `DELETE`).
- Campo `prefferModel` escrito com dois "f".
