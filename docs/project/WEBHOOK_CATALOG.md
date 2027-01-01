# Catálogo de webhooks do GPT Maker

Fonte das chaves de evento: `GET/PUT /v2/agent/{agentId}/webhooks` em <https://developer.gptmaker.ai/> (doc, 2026-12-16).
Fonte dos campos: exemplos fornecidos pelo usuário no prompt mestre — **referência inicial, não schema definitivo**.
A documentação **não** descreve payload, método HTTP, assinatura, retry, timeout nem ordem de entrega.
Nenhum evento foi confirmado por amostra real ainda.

## Eventos

| Evento (prompt) | Chave documentada | Campos de referência (prompt) | Status | Automações |
|---|---|---|---|---|
| Nova mensagem | `onNewMessage` | `date`, `images`, `role`, `fromAd`, `documents`, `contactName`, `channel`, `messageId`, `contextId`, `videos`, `message`, `assistantId`, `referral`, `audios`, `contactPhone` | pend (amostras) | 1, 7, 8, 15, 16, 18, 21 |
| Não souber responder | `onLackKnowLedge` | `assistantId`, `question`, `channel`, `contextId` | pend | 9 |
| Primeiro atendimento | `onFirstInteraction` | `agentId`, `interactionId`, `protocol`, `name`, `recipient`, `channel`, `contextId`, `channelId` | pend | 8, 15, 18 |
| Iniciar atendimento | `onStartInteraction` | mesmos do primeiro atendimento | pend | 18 |
| Humano assumiu | **não encontrada na lista documentada** | `agentId`, `interactionId`, `protocol`, `usernameAccount`, `name`, `recipient`, `channel`, `contextId`, `channelId` | pend — investigar como esse evento é configurado | 18 |
| Agente transferiu para humano | `onTransfer` | `summary`, `agentId`, `name`, `recipient`, `channel`, `contextId`, `channelId` (sem `interactionId` no exemplo) | pend | 4, 18 |
| Finalizar atendimento | `onFinishInteraction` | `agentTransferAt`, `interactionId`, `agentId`, `humanEmail`, `observation`, `channel`, `humanParticipated`, `contextId`, `humanName`, `protocol`, `transferAt`, `startAt`, `finishAt`, `humanId`, `name`, `recipient`, `categorizedBy`, `category`, `workspaceId` | pend | 4, 18, 21 |

Eventos documentados fora do escopo atual (não usar): `onCreateEvent`, `onCancelEvent` (agendamentos).

## Fatos confirmados (2026-12-18)
- `GET /v2/agent/{id}/webhooks` devolve exatamente 8 chaves: `onNewMessage`, `onLackKnowLedge`, `onTransfer`, `onFirstInteraction`, `onStartInteraction`, `onFinishInteraction`, `onCreateEvent`, `onCancelEvent` (teste). **"Humano assumiu" não é configurável pela API**; a automação 18 usa a 1ª mensagem humana do atendimento.
- Origem (`fromAd`, `referral`) e "não soube responder" não existem na API de leitura (teste): 8 e 9 dependem destes webhooks.
- A arquitetura trata o webhook como sinal e reconcilia chats e atendimentos pela API ([ARCHITECTURE.md](ARCHITECTURE.md)).

## Questões técnicas abertas (Fase 1)
- ~~`assistantId` × `agentId`~~: mesmo identificador (confirmado, 2026-12-22).
- ~~`contextId` × `chatId`~~: iguais no WhatsApp (Z_API) (confirmado, 2026-12-22).
- Só `onFinishInteraction` traz `workspaceId` no exemplo: como associar os demais ao workspace? (hipótese: pelo agente cadastrado)
- Chave de idempotência por evento: `messageId` (mensagem), `interactionId` + tipo (atendimento); `onTransfer` e `onLackKnowLedge` sem ID próprio no exemplo.
- ~~Formato e fuso das datas~~: ISO 8601 em UTC (confirmado, 2026-12-22).
- Anexos: foto e áudio confirmados, link **público** (ver contrato); falta saber se expiram e o formato de documento e vídeo.
- Entrega: retry? duplicatas? ordem?
- Webhooks já configurados nos agentes do piloto apontam para outro sistema? (uma URL por evento)

Use a skill `webhook-contract-validation` para fechar cada item.

## Ingestão implementada (2026-12-19, incremento 2.4 — testada só com fixtures fictícias)
- URL: `POST /webhook/5b1a0000-aaaa-4bbb-8ccc-000000000001/gptm/{segredo}/{evento}`, uma por evento (o prefixo é o `webhookId` do node, que o n8n 3.6.6 exige em caminhos com parâmetro — confirmado por teste em 2026-12-21). Segredo de 32–128 caracteres `[A-Za-z0-9_-]`, guardado como sha256 em `tenants`. Endereço público só com túnel (2.8).
- Mínimo exigido: corpo objeto JSON (≤512 KB) e agente (`agentId` ou `assistantId`) cadastrado no cliente. O resto é validado na normalização; o que falhar fica `failed` com o motivo e pode ser reprocessado depois de ajustar o contrato.
- Deduplicação: `messageId` (mensagem), `interactionId` + evento (atendimentos), hash do corpo em janela de 10 minutos (`onTransfer`, `onLackKnowLedge`, ou quando falta o ID; D-065). As amostras reais confirmaram que esses dois não trazem data nem ID: sem a janela, a segunda transferência do mesmo cliente seria descartada.
- Mensagem → chat: `chats.chat_id = contextId` ou `chats.context_id = contextId` (**hipótese**; confirmado só para chats da API: `public-api-<agente>-<contextId>`). Sem chat, a mensagem espera a sincronização criar o chat (até ~10 h).
- Datas aceitas: epoch ms, epoch s ou ISO, entre 2000 e 2100 (formato real é hipótese); fora disso o campo fica vazio e vale a hora de recebimento.
- Cabeçalhos: valor só de `content-type`, `content-length`, `user-agent`, `x-request-id`; dos demais, só o nome (para descobrir assinatura).
- Fixtures fictícias em `tests/fixtures/webhooks/` (não são amostras reais).

## Plano de captura de amostras reais (2.8 — preparado em 2026-12-21, aguarda autorização)
Fatos (leitura em 2026-12-21): o sandbox tem um único agente (`GPTM | ANALISTA | POC`), sem nenhum webhook configurado (as 8 chaves vazias); o canal `teste` (Z_API) está conectado e sem agente. Webhooks são por agente, então o canal precisa de um agente de laboratório.

| Passo | Efeito | Autorização |
|---|---|---|
| 1. Criar o agente `GPTM \| LAB \| WEBHOOK` (`POST /v2/workspace/{workspaceId}/agents`, endpoint pela descrição do node oficial) com instrução simples de atendimento fictício | Escrita no GPT Maker; consome créditos ao responder | Sim |
| 2. Vincular o canal `teste` (Z_API) ao agente (`PUT /v2/channel/{channelId}` com `agentId`) | Escrita no GPT Maker | Sim |
| 3. Túnel: contêineres `nginx` (só repassa `/webhook/<webhookId>/gptm/…`, o resto 404 — o editor do n8n não fica exposto) + `cloudflared` em túnel rápido, numa branch da stack | Baixa duas imagens oficiais; endereço público temporário | Sim |
| 4. Gerar o segredo do sandbox (no `.env`, hash em `tenants`) | Local | Não |
| 5. Publicar `GPTM \| CORE \| INGESTAO \| WEBHOOK` | Recebe eventos reais | Sim |
| 6. Configurar os 6 webhooks do agente de laboratório (`PUT /v2/agent/{agentId}/webhooks`) | Escrita no GPT Maker | Sim |
| 7. Gerar tráfego: o usuário conversa com o número do canal `teste`, assume, transfere e finaliza atendimentos no painel, faz uma pergunta fora do conhecimento | Mensagens reais com o agente de laboratório | Usuário |
| 8. Extrair e anonimizar: `python -I tests/tools/webhook_samples.py --since <início> --write` → `tests/fixtures/webhooks/real/`; comparar com a referência; atualizar este catálogo | Local | Não |
| 9. Ativar `GPTM \| CORE \| INGESTAO \| NORMALIZACAO` e conferir o processamento das amostras | Grava no banco do projeto | Sim |
| 10. Encerrar: esvaziar os webhooks do agente (`PUT`, valores `""`) e parar o túnel (o endereço muda a cada início) | Escrita no GPT Maker | Sim |

### Execução (2026-12-21, com autorização)
| Passo | Resultado |
|---|---|
| 1. Criar o agente de laboratório | **Bloqueado**: `POST /v2/workspace/{id}/agents` → 400 `jobDescription is required` (campo obrigatório, não marcado assim no node) e, com ele, 500 `403 FORBIDDEN "AGENTS_LIMIT_REACHED"` (limite de agentes do plano do sandbox; nada foi criado) |
| 2. Vincular o canal `teste` | Não feito (depende do passo 1) |
| 3. Túnel restrito | No ar (branch `feat/gptm-webhook-tunnel` da stack): fora do caminho do webhook tudo responde 404 (`/`, editor, `/rest/login`, outros webhooks); `GET` no caminho → 403 |
| 4. Segredo | Gerado no `.env` (`GPTM_WEBHOOK_SECRET_SANDBOX`), sha256 em `tenants` |
| 5. Publicar a ingestão | Publicada; pelo túnel: segredo inválido → 404, segredo certo sem agente → 400 `agent_missing` (registros de teste apagados) |
| 6. Configurar webhooks | Aguardando a escolha do agente (passo 1) |
| 9. Normalização | Ativa (varredura por minuto) |

### Captura com o analista (2026-12-22, decisão do usuário: "Usar o analista")
- **Encerrada em 2026-12-22, 20:18 UTC**: canal sem agente, 8 webhooks vazios, configuração do analista igual à original (conferido por GET) e túnel parado. `PUT /v2/agent/{id}/webhooks` com `""` **limpa** o webhook (teste).
- Estado durante a captura: canal `teste` (Z_API) vinculado ao `GPTM | ANALISTA | POC` e os 6 webhooks do projeto configurados nele. Antes: canal sem agente e as 8 chaves vazias. `PUT /v2/agent/{id}/webhooks` com 6 chaves → 200; `onCreateEvent` e `onCancelEvent` continuaram vazias (teste).
- Efeitos no período: quem escrever para o número de teste recebe resposta do analista (só JSON); chamadas de análise também geram eventos.
- `enabledHumanTransfer` do analista ligado em 2026-12-22 (era `false`; autorizado) para tentar disparar `onTransfer` (**hipótese**). `PUT /v2/agent/{id}/settings` com a configuração completa → 200; o GET mostrou só esse campo alterado.
- Desfazer: canal com `agentId: null`; os 6 webhooks com `""`; `enabledHumanTransfer: false`; depois parar o túnel.

## Primeiras amostras reais (2026-12-22, canal Z_API, 5 × `onNewMessage`) — confirmado por teste
- Os 15 campos da referência vieram, nenhum a mais. `date` é ISO 8601 em UTC (`+00:00`, milissegundos); `contactPhone` só dígitos, com DDI e sem `+`; `channel` = `WHATSAPP` (na API o canal é `Z_API`); `referral` nulo, `fromAd` booleano, anexos como listas vazias.
- `assistantId` = `agentId` da API. `messageId` = `id` da mensagem na API (mensagens do cliente e resposta visível).
- **`contextId` = `chat_id` da API no WhatsApp, no formato `<id do canal>-<telefone>`**: o telefone faz parte da chave do chat.
- O evento também dispara para mensagens **internas** que a API de mensagens não lista: `role: tool` (texto de instrução de uma intenção executada) e `assistant` com texto vazio (chamada da ferramenta). A normalização as marca como processadas sem gravar em `messages` (D-065).
- Chegada em 0,3 a 3,7 s; fora de ordem (as três do mesmo turno chegaram juntas, não na ordem de `date`); nenhuma repetida.
- Sem cabeçalho de assinatura: a autenticação depende só do segredo na URL.
- Mensagem enviada com a IA desligada no chat também gera `onNewMessage`. `onFirstInteraction` e `onStartInteraction` não vieram para essa conversa (o chat já existia): em observação.

### `onFinishInteraction` (1 amostra, 2026-12-22)
- Os 19 campos da referência vieram, nenhum a mais. `contextId` = `chat_id`; `interactionId` = o da API; `recipient` = telefone só com dígitos; `protocol` é número; datas ISO 8601 em UTC; `category`, `categorizedBy`, `observation` e `agentTransferAt` nulos; `humanParticipated` booleano.
- `finishAt` é igual à hora da última resposta do agente, mas o evento chegou 10 min depois. Encerramento automático por inatividade, com a hora da última mensagem (visto de novo na 2ª amostra).
- Normalizado sem erro: atendimento `RESOLVED` com as três datas.

### Contrato dos 6 eventos (52 amostras, 2026-12-22, um canal Z_API, um agente) — confirmado por amostra
| Evento | Amostras | ID nativo | Data no corpo | Observação |
|---|---|---|---|---|
| `onNewMessage` | 42 | `messageId` | `date` | Boa parte são mensagens internas (ferramenta) |
| `onStartInteraction` | 3 | `interactionId` | não | Todo atendimento novo |
| `onFirstInteraction` | 1 | `interactionId` | não | Junto com `onStartInteraction`, quando o chat é novo (a conversa tinha sido recriada segundos antes) |
| `onTransfer` | 3 | não | não | Corpo só muda se mudar o nome do contato; `summary` nulo; sem `interactionId`: ligar pelo `contextId` ao atendimento aberto |
| `onLackKnowLedge` | 1 | não | não | `question` é a pergunta reescrita pelo agente; chegou antes da resposta. Usado pela automação 9: a data é a do recebimento, e o `contextId` (tem o telefone) fica só no evento bruto |
| `onFinishInteraction` | 2 | `interactionId` | `startAt`, `transferAt`, `finishAt` | Único com `workspaceId` |

- Em todos, exatamente os campos da referência: nenhum a mais, nenhum a menos. Nenhuma entrega repetida. Fixtures anonimizadas em `tests/fixtures/webhooks/real/`.
- Eventos de início sem data: `interactions.start_at` fica vazio até a sincronização (de hora em hora) trazer o valor da API; `interaction_events.occurred_at` usa a hora de recebimento.
- **Anexos**: `images` e `audios` são listas de links (`https://gpt-files.com/…`, sem extensão), com `message` vazio; foto e áudio vêm em eventos separados. O link abre **sem autenticação** (HEAD → 200, `image/jpeg` e `audio/ogg`): tratar como dado pessoal (D-066). Na API a mesma mensagem tem `type` `IMAGE`/`AUDIO` e `imageUrl`/`audioUrl`.
- **Encerramento automático**: `onFinishInteraction` chegou 10 minutos depois da última mensagem nos 2 casos, com `finishAt` igual à hora dela. Atendimento encerrado porque o chat foi apagado não gerou o evento (24 min de espera): quem reconcilia é a sincronização.
- **Em aberto**: documento e vídeo sem amostra real; menos de 5 amostras em 5 dos 6 eventos (meta da skill); outros canais; repetição de entrega em caso de erro nosso. Na API, o atendimento transferido em que ninguém assumiu fica sem `transferAt`: o campo é a última vez que uma pessoa assumiu, e o pedido aparece como notificação da conversa (`API_CATALOG.md`, 2026-12-31).
