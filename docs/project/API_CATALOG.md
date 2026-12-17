# Catálogo da API do GPT Maker

Base: `https://api.gptmaker.ai` · Autenticação: header `Authorization: Bearer <token>` (token em app.gptmaker.ai → developers) — **documentado**.
Fonte: <https://developer.gptmaker.ai/> (lida em 2026-12-16). Nenhum endpoint foi **confirmado por teste** ainda.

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
| Criar agente | `POST /v2/workspace/{workspaceId}/agents` (name, behavior, communicationType, type, job*) | doc | PoC analista (autorizada) |
| Webhooks agente | `GET`/`PUT /v2/agent/{agentId}/webhooks` (uma URL por evento) | doc | Ingestão (PUT com autorização) |
| Conversa | `POST /v2/agent/{agentId}/conversation` (`contextId`, `prompt`, opcional `callbackUrl`, `chatName`, `phone`…) → `message`, `images`, `audios`, `documents` | doc | Analistas IA, 10 |
| Adicionar contexto | `POST /v2/agent/{agentId}/add-message` (`role` user/assistant) | doc | Não previsto |
| Intenções | `GET /v2/agent/{agentId}/intentions` | doc | 24 |
| Treinamentos | `GET /v2/agent/{agentId}/trainings`; `POST` (criar) | doc | 9, 24 (POST com aprovação) |
| Chats | `GET /v2/workspace/{workspaceId}/chats?agentId&page&pageSize&query` | doc | Histórico, 2, 4, 7, 21 |
| Mensagens do chat | `GET /v2/chat/{chatId}/messages?page&pageSize` | doc | Histórico, todas as análises |
| Enviar mensagem | `POST /v2/chat/{chatId}/send-message` (`message`, mídia, `replyMessageId`) → `success`, `messageId` | doc | 2 (com aprovação) |
| Atendimentos | `GET /v2/workspace/{workspaceId}/interactions?agentId&page&pageSize` → `status` RUNNING/WAITING/RESOLVED, `startAt`, `transferAt`, `resolvedAt`, `chatId` | doc | 4, 18 |
| Mensagens do atendimento | `GET /v2/interaction/{interactionId}/messages` | doc | 4 |
| Canais | `GET /v2/workspace/{workspaceId}/channels`, `GET /v2/channel/{channelId}/config` | doc | Cadastro, tipo de canal |
| Criar canal | `POST /v2/workspace/{workspaceId}/create-channel` (`name`, `type`, `agentId` opcional) | doc | Canal `GPTM \| ALERTAS` (com autorização) |
| Iniciar conversa | `POST /v2/channel/{channelId}/start-conversation` (`phone`, `message`) — "só para canais do tipo WhatsApp não oficial" | doc | Alertas internos |

Tipos de canal (enum): `Z_API`, `WHATSAPP`, `INSTAGRAM`, `CLOUD_API`, `TELEGRAM`, `WIDGET`, `MESSENGER`, `MERCADO_LIVRE`, `TWILIO_SMS` (doc).
Modelos (`prefferModel`) incluem `CLAUDE_5_5_HAIKU`, `CLAUDE_5_5_SONNET`, `CLAUDE_5_5_OPUS`, família GPT, DeepSeek, Sabiá; **sem Gemini** (doc).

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
