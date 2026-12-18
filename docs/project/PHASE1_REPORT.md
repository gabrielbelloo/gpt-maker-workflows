# Relatório da Fase 1 — diagnóstico e viabilidade

Data: 2026-12-18 · Estado: **Aguardando aprovação** do usuário para iniciar a Fase 2.
Este relatório consolida a investigação. O desenho detalhado está em [ARCHITECTURE.md](ARCHITECTURE.md), o schema em [DATA_MODEL.md](DATA_MODEL.md), o plano em [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) e os testes em [TEST_STRATEGY.md](TEST_STRATEGY.md).

Legenda: **doc** = documentado · **teste** = confirmado por teste · **hipótese** · **dependência** externa · **limitação**.

## 1. Diagnóstico técnico

1. **O GPT Maker serve como provedor de IA** (teste). O agente analista com `GPT_6_LUNA` acertou 100% em 26 casos fictícios, a 1 crédito e ~4 s por chamada. Alternativa: `CLAUDE_5_5_HAIKU` (98%). Relatório: `tests/reports/2026-12-18-analyst-model-benchmark.md`.
2. **Cada chamada ao analista cria um chat (`type: API`) e um atendimento (`channelType: API`) no workspace do analista** (teste: 479 atendimentos criados pelo benchmark). Consequências: o analista não pode morar no mesmo workspace que é analisado sem filtro, e o tráfego sintético precisa ser excluído das análises.
3. **A API sozinha sustenta 11 das 13 automações.** Chats (ordenados por `time` decrescente) e atendimentos (ordenados por `startAt` decrescente, com `pages`/`count`) permitem leitura incremental (teste). Os webhooks reduzem a latência, mas não são pré-requisito, **exceto para 8 e 9**:
   - origem (`fromAd`, `referral`) não existe nas respostas da API (teste, amostras do sandbox) → **8 depende de webhook** e não tem histórico de origem;
   - "não soube responder" só existe como evento `onLackKnowLedge` (doc) → **9 depende de webhook** e começa sem histórico.
4. **O evento "Humano assumiu" não pode ser configurado pela API**: `GET /v2/agent/{id}/webhooks` devolve só 8 chaves, sem ele (teste). A automação 18 mede a entrada humana pela primeira mensagem com `userId` dentro do atendimento (API).
5. **Contrato dos webhooks continua sem amostra real**: payload, assinatura, retry, ordem e duplicidade não são documentados. A arquitetura trata o webhook como sinal e a API como fonte de verdade (reconciliação periódica).
6. **O sandbox não serve de base de dados real**: TRIAL, 1 agente (ocupado pelo analista), ~57 créditos, só tráfego sintético. Dados reais dependem do token do workspace real.
7. **HTTP 200 não garante sucesso** na conversa (`success:false` e mensagens vazias) e `contextId` > 52 caracteres falha (teste). O cliente do analista valida `success`, mensagem não vazia, JSON, schema e evidência literal.
8. **O ambiente local é adequado ao desenvolvimento**, não à produção: n8n roda num PC; com a máquina desligada, webhooks se perdem (a reconciliação pela API recupera chats e atendimentos, mas **não** origem nem perguntas sem resposta). Hospedagem de produção é decisão da Fase 9.

## 2. Inventário de tecnologias

| Componente | Versão / estado | Fonte |
|---|---|---|
| n8n | 3.6.6, Docker, `127.0.0.1:5678`, SQLite interno | RUNBOOK (teste) |
| Node `@gptmaker/n8n-nodes-gptmaker` | 1.0.5, 42 operações; faltam `start-conversation` e mensagens do atendimento (usar HTTP Request) | API_CATALOG (teste) |
| PostgreSQL | 18.3, banco `gptm_intel` com papel próprio, `127.0.0.1:5434` | RUNBOOK (teste) |
| Redis | 8.6.2, parado; não necessário (fila no Postgres) | RUNBOOK |
| WAHA | 2026.9.2 com API key; sessão desconectada | RUNBOOK (teste) |
| GPT Maker API v2 | 13 leituras e 6 tipos de escrita confirmados | API_CATALOG (teste) |
| Cloudflare Tunnel | `cloudflared` não instalado | dependência |
| Google Sheets | sem credencial no n8n | dependência |
| HubSpot | sem conta | dependência (fase Vendedor) |
| Python 3.14 local | scripts de investigação e benchmark | teste |

Workflows existentes no n8n (`Agente de IA de Agendamento`, `AI SDR whatsapp` etc.) não pertencem ao projeto e não são reaproveitados.
Nenhuma das 13 automações tem implementação prévia (repositório sem `workflows/` nem `db/`).

## 3. Recursos disponíveis no GPT Maker (conta sandbox, 2026-12-18)

| Recurso | Estado |
|---|---|
| Workspace `Meu Workspace` | TRIAL, saldo finito (~57 créditos), limite de 1 agente |
| Agente `GPTM \| ANALISTA \| POC` | Analista de teste, `GPT_6_LUNA`, sem treinamentos, webhooks vazios (`""`) |
| Canal `GPTM \| ALERTAS` | WhatsApp não oficial, sem agente, **desconectado** (aguarda número) |
| Canal Z_API "teste" | Conectado, sem agente — canal de testes (D-034) |
| Widget do site | Conectado, sem agente |
| Mercado Livre "teste" | Desconectado, ligado ao analista |

## 4. Matriz de viabilidade das 13 automações

Viabilidade: **Alta** = dados e endpoints confirmados · **Média** = viável com limitação conhecida · **Condicionada** = depende de algo ainda não disponível.

| Nº | Automação | Fonte principal | IA | Viabilidade | Limitações e dependências |
|---|---|---|---|---|---|
| 14 | Créditos | API créditos (workspace e agente por dia/modelo) | Não | **Alta** | Saldo finito confirmado → projeção de esgotamento possível. Nenhuma outra dependência |
| 1 | Radar de intenção | Mensagens (webhook ou sincronização) | Sim | **Alta** | Benchmark 100%. Precisa da lista de produtos por cliente e de dados reais |
| 15 | Identidade única | `contactId`, telefone, e-mail (chats/atendimentos) | Só ambíguos (revisão humana) | **Alta** | Telefone vem como `recipient`/`contactPhone`; normalização E.164 sem biblioteca (Code node) — testar com números reais |
| 16 | CRM automático | Mensagens + registro canônico | Sim | **Alta** (canônico) · **Condicionada** (HubSpot) | Conta HubSpot gratuita do usuário para homologar o adaptador |
| 4 | Não resolvidos | Atendimentos + mensagens do atendimento | Sim (insatisfação, severidade) | **Alta** | Sinais (a), (c), (d), (e) determinísticos; (b) e severidade por IA |
| 2 | Recuperador | Oportunidades (1) + `send-message` | Sim (rascunho) | **Média** | Comportamento de `send-message` em canal oficial (janela de 24h) não documentado; envio só após aprovação |
| 7 | Voice of Customer | Mensagens de clientes | Sim | **Média** | Lista inicial de categorias depende de amostra real; custo proporcional ao volume |
| 18 | Gargalos | Atendimentos (`startAt`, `transferAt`, `resolvedAt`) + mensagens | Não | **Média** | Sem evento "humano assumiu" pela API (uso da 1ª mensagem humana); p90 exige ≥4 semanas (importação de 90 dias cobre) |
| 21 | Churn | Mensagens + casos da 4 + VoC (7) | Sim | **Média** | Sem Stripe; depende de 4 e 7 rodando |
| 8 | Origem e conversão | `fromAd`/`referral` do webhook + marcação humana | Não | **Condicionada** | Só via webhook (túnel + autorização para configurar); sem histórico; plataformas de anúncio não informadas |
| 9 | Fábrica de conhecimento | `onLackKnowLedge` + treinamentos + docs públicas | Sim | **Condicionada** | Só via webhook; criação de treinamento só com aprovação |
| 10 | Laboratório | `/conversation` nos agentes reais | Sim (avaliação) | **Média** | Gasta créditos do cliente, cria chats/atendimentos e **pode disparar intenções (chamadas HTTP reais) do agente** → exige revisão das intenções e autorização por agente |
| 24 | Auditor | Agentes, settings, intenções, treinamentos | Sim | **Alta** | Só leitura; recomendações nunca aplicadas |

## 5. Integrações necessárias

| Integração | Para quê | Estado | Quem providencia |
|---|---|---|---|
| Token do workspace real | Dados reais, piloto, homologação | Pendente | Usuário |
| Workspace/agente do analista em produção | Onde as chamadas de IA rodam e são cobradas | **Decisão pendente** (seção 8) | Usuário |
| Credencial GPT Maker no n8n | Todos os workflows | A criar (Fase 2) | Agente |
| Credencial Postgres `gptm_intel` no n8n | Persistência | A criar (Fase 2) | Agente |
| Google Sheets (OAuth) | Filas, aprovações, relatórios | Pendente | Usuário (conta Google) |
| Número no `GPTM \| ALERTAS` | Alertas | Pendente | Usuário (QR code) |
| Cloudflare Tunnel | Receber webhooks | Pendente | Agente instala; domínio opcional do usuário |
| Webhooks nos agentes reais | Eventos (obrigatório para 8 e 9) | Exige autorização (escrita) | Usuário autoriza |
| HubSpot gratuito | Homologar adaptador de CRM (16) | Pendente | Usuário |

## 6. Dependências técnicas entre automações

```text
CORE (Fase 2) ──► 14
CORE ──► 15 ──► 1 ──► 2
              └──► 16 ──► adaptador CRM
CORE ──► 4 ──► 21 ◄── 7
CORE ──► 18
CORE + webhooks ──► 8 (usa oportunidades de 1 e marcação humana)
CORE + webhooks ──► 9 ──► 10 (perguntas de referência) ◄── 24 (lê os mesmos dados de agente)
```

Leituras entre automações documentadas e permitidas (AGENTS.md §2, regra 4): 21 lê casos da 4 e itens da 7; 2 lê oportunidades da 1; 8 lê oportunidades da 1; 10 usa dúvidas frequentes registradas pela 9.

## 7. Riscos

| # | Risco | Impacto | Mitigação |
|---|---|---|---|
| R1 | Chamadas do analista poluem o workspace onde rodam (chats e atendimentos `API`) e consomem créditos | Dados falsos nas análises; custo | Analista em workspace dedicado; filtro por `type = API` e prefixos `gptm-analyst-`/`gptm-lab-`; registro de cada execução |
| R2 | Contrato de webhook desconhecido (formato, retry, ordem, duplicata) | Perda ou duplicação de eventos | Gravar bruto, chave de deduplicação, reconciliação periódica pela API |
| R3 | n8n local desligado perde webhooks | 8 e 9 perdem eventos sem recuperação | Aceitável no desenvolvimento; hospedagem 24×7 antes da produção (Fase 9) |
| R4 | Custo de IA cresce com o volume | Créditos | Análise por conversa ociosa, não por mensagem (seção 8); medir créditos por automação; limite diário por cliente |
| R5 | Laboratório (10) dispara intenções reais do agente | Efeito externo não autorizado | Rodar só em agentes autorizados, após revisar intenções; nunca em agente com intenção de escrita sem aprovação |
| R6 | Modelo deixa de responder (já visto em 3 modelos) | Análises falham | Verificação diária do modelo; troca para `CLAUDE_5_5_HAIKU` por configuração |
| R7 | Limites de taxa não documentados | Erros na importação de 90 dias | Paginação sequencial, pausa entre páginas, backoff em 429/5xx, medição |
| R8 | Dados de clientes-chave processados no workspace do usuário | LGPD/contrato | Decisão por cliente: analista no workspace do próprio cliente ou consentimento (seção 8) |
| R9 | Número de WhatsApp não oficial bloqueado | Alertas param | Alertas também na planilha; WAHA como reserva |
| R10 | Rotulagem de ~50 casos por automação (≈600 rótulos) | Atraso na homologação | Planilha de rotulagem com caso pré-preenchido; rotular por automação, na ordem do plano |
| R11 | Normalização de telefone sem biblioteca | Vínculos perdidos ou errados (15) | Regras conservadoras (só vínculo exato); casos incertos vão para revisão |
| R12 | Postgres compartilhado com outros projetos da stack, sem backup automatizado | Perda de dados | Backup diário do `gptm_intel` na Fase 2 |

## 8. Decisões que dependem do usuário

1. ~~**Onde roda o analista**~~ — decidido (D-039): sandbox no piloto; por cliente na entrada de cada cliente-chave.
2. ~~**Quando analisar uma conversa**~~ — decidido (D-040): 15 min sem mensagem nova. Texto original: a regra confirmada diz "por evento (nova mensagem do cliente)". Recomendação: o evento agenda a análise, que roda quando a conversa fica 15 minutos sem mensagem nova (uma análise por conversa ativa, não uma por mensagem).
3. **Autorizar o início da Fase 2** com o plano de [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

## 9. Critérios de aceite

Gerais e por automação em [TEST_STRATEGY.md](TEST_STRATEGY.md). Critério de produção (D-012/Grill R4-Q8): testes próprios + ≥80% de concordância em ~50 casos rotulados (exceto 14) + 2 semanas em modo sombra + aprovação expressa.
