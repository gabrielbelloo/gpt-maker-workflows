# AGENTS.md — GPT Maker Intelligence

Instruções permanentes para qualquer agente de desenvolvimento (humano ou IA) que trabalhe neste repositório.
Fonte do escopo: prompt mestre do projeto e entrevista Grill Me confirmada em 2026-12-16 ([docs/project/GRILL_DECISIONS.md](docs/project/GRILL_DECISIONS.md)).

## 1. Objetivo

Construir 13 automações de negócio, organizadas em 4 módulos, sobre a API e os webhooks do GPT Maker, orquestradas pelo n8n e persistidas em PostgreSQL.
O piloto opera no workspace do próprio usuário (equipe GPT Maker). A arquitetura deve estar pronta para atender, no futuro, clientes-chave com regras de negócio próprias.

## 2. Escopo aprovado — whitelist

**As 13 automações abaixo são a lista exclusiva do que pode ser desenvolvido.** Os números são os identificadores originais, preservados para rastreabilidade.

| Módulo | Nº | Automação |
|---|---|---|
| VENDEDOR — inteligência comercial | 1 | Radar de intenção de compra |
| | 2 | Recuperador inteligente de oportunidades |
| | 15 | Identidade única do cliente |
| | 16 | CRM que se atualiza sozinho |
| ATENDENTE — atendimento que evolui | 4 | Detector de problemas não resolvidos |
| ESTRATÉGICO — inteligência de negócio | 7 | Voice of Customer |
| | 8 | Inteligência de origem e conversão |
| | 14 | Controle inteligente de consumo de créditos |
| | 18 | Detector de gargalos operacionais |
| | 21 | Alerta antecipado de churn |
| TREINADOR — evolução contínua dos agentes | 9 | Fábrica automática de conhecimento |
| | 10 | Laboratório de testes e qualidade |
| | 24 | Auditor e consultor automático de agentes |

Descrição funcional completa e regras de negócio confirmadas: [docs/project/PROJECT_SCOPE.md](docs/project/PROJECT_SCOPE.md).

### Responsabilidades dos módulos

- **Vendedor**: identificar, qualificar, acompanhar e recuperar oportunidades comerciais (1, 2, 15, 16).
- **Atendente**: exclusivamente a automação 4. Nenhuma outra responsabilidade.
- **Estratégico**: transformar dados de atendimento e operação em inteligência de decisão (7, 8, 14, 18, 21).
- **Treinador**: avaliar qualidade dos agentes, lacunas de conhecimento e evolução de treinamentos (9, 10, 24).

### Regras contra ampliação de escopo

1. Não desenvolver nada fora da whitelist, mesmo que pareça útil.
2. Não ampliar responsabilidades de um módulo nem mover automações entre módulos.
3. Não transformar recomendação técnica em requisito funcional.
4. Uma automação pode **ler** dados produzidos por outra quando necessário e documentado (ex.: 21 usa os casos da 4). Isso não transfere responsabilidade.
5. Componentes técnicos compartilhados (ingestão, normalização, persistência, cliente da API, logs, tratamento de erros, adaptadores de CRM) não são automações de negócio e são permitidos.
6. Ideias novas vão para a seção "Sugestões opcionais" de [docs/project/DECISION_LOG.md](docs/project/DECISION_LOG.md), **sem implementação**.
7. Na dúvida se algo está no escopo: pergunte ao usuário antes de construir.

## 3. Decisões confirmadas que todo agente deve respeitar

Resumo; detalhes e justificativas em [docs/project/GRILL_DECISIONS.md](docs/project/GRILL_DECISIONS.md) e [docs/project/DECISION_LOG.md](docs/project/DECISION_LOG.md).

- **Multi-cliente desde o início**: cliente (tenant) = workspace GPT Maker. Toda tabela de dados de negócio carrega `workspace_id`. Regras de negócio, limites, adaptador de CRM, canal de alerta e responsáveis ficam em configuração por cliente — nunca fixos no código.
- **Orquestração**: n8n em Docker na stack local `n8n-waha-local` (repositório separado). Webhooks públicos via Cloudflare Tunnel.
- **Persistência**: banco `gptm_intel` com usuário próprio no Postgres da stack, separado do banco interno do n8n.
- **IA**: o próprio GPT Maker é o provedor — agentes "analistas" dedicados chamados por `POST /v2/agent/{agentId}/conversation`, com `contextId` novo por chamada e validação do JSON retornado. Uso a confirmar por prova de conceito. Gemini gratuito vetado para dados reais.
- **CRM**: registro comercial canônico no Postgres + interface de adaptadores; HubSpot gratuito apenas como adaptador de referência para homologação.
- **Saídas humanas**: alertas por WhatsApp (canal não oficial do GPT Maker sem agente, `GPTM | ALERTAS`; WAHA como alternativa) e filas/aprovações/relatórios no Google Sheets.
- **Autonomia**: IA pode classificar, extrair e gravar no banco do projeto. **Toda escrita externa exige aprovação humana** (mensagem a cliente, treinamento, intenção, configuração de agente, webhook, CRM de produção).
- **Histórico**: importar ~90 dias pela API, depois seguir por webhooks. Retenção: mensagens brutas 12 meses; agregados sem dados pessoais sem prazo.

## 4. Metodologia de desenvolvimento

O projeto segue fases sequenciais (detalhe em [docs/project/IMPLEMENTATION_PLAN.md](docs/project/IMPLEMENTATION_PLAN.md)):

1. Investigação e planejamento (sem implementar, sem alterar serviços externos) → **aguardar aprovação expressa**.
2. Infraestrutura compartilhada.
3. Automação 14 (antecipada por decisão do usuário).
4. Vendedor → 5. Atendente → 6. Estratégico → 7. Treinador.
8. Integração e homologação → 9. Preparação para produção.

Regras:
- Entender antes de implementar: investigar ambiente, documentação e contratos antes de escrever workflows.
- Diferenciar sempre: **documentado**, **confirmado por teste**, **hipótese**, **dependência externa**, **limitação**.
- Não inventar endpoints, campos ou comportamentos do GPT Maker. Fonte: <https://developer.gptmaker.ai/> + testes registrados.
- Entregas pequenas e incrementais; uma automação por vez.
- Não avançar de fase sem autorização do usuário.

## 5. Convenções

- **Idioma**: documentação e mensagens ao usuário em português (pt-BR). Código, tabelas, colunas, chaves JSON internas em inglês, `snake_case`.
- **Workflows n8n**: nome `GPTM | MODULO | AUTOMACAO | FUNCAO` (sem acentos, maiúsculas). Ex.: `GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE`. Componentes compartilhados usam o módulo `CORE`.
- **Estrutura de diretórios planejada** (criar conforme a necessidade, não antecipadamente):
  - `workflows/<modulo>/` — exportações JSON dos workflows n8n
  - `db/migrations/` — migrações SQL versionadas
  - `tests/` — fixtures, payloads de exemplo e testes
  - `docs/project/` — documentação viva do projeto
- **Git**: trabalho em branches (`setup/…`, `feat/…`, `fix/…`). O usuário autorizou o agente a commitar, fazer push, validar e fazer merge das próprias branches neste repositório. Isso **não** autoriza ações fora do git (ver seção 7).

## 6. Padrões de qualidade

- Workflows pequenos, com responsabilidade única, entradas e saídas previsíveis e tratamento de erro.
- Idempotência em toda ingestão e em todo efeito externo (chaves nativas: `messageId`, `interactionId`, etc.; ver [docs/project/WEBHOOK_CATALOG.md](docs/project/WEBHOOK_CATALOG.md)).
- Toda saída de IA tem schema, nível de confiança e evidência (trecho/ID da mensagem). Sem evidência → campo vazio, nunca inventado.
- Regras determinísticas antes de IA quando forem suficientes.
- Uma automação só é "Concluída" com testes executados e evidências registradas em [docs/project/TEST_STRATEGY.md](docs/project/TEST_STRATEGY.md) e no status.
- Critério de produção por automação: testes próprios + ≥80% de concordância com ~50 casos rotulados pelo usuário (exceto 14) + 2 semanas em modo sombra + aprovação expressa.

## 7. Segurança

- Nunca expor tokens, senhas ou chaves em código, logs, commits, chat ou documentação. Segredos ficam em `.env` (ignorado pelo git) ou nas credenciais do n8n.
- **Ações que exigem autorização expressa do usuário, caso a caso**: ativar/publicar workflows; alterar agentes, treinamentos, intenções, configurações ou webhooks no GPT Maker; enviar mensagens reais; alterar registros de clientes; excluir dados; alterar banco de produção; qualquer HTTP de escrita em serviço externo.
- Toda requisição HTTP que escreve dados é tratada como crítica.
- Webhooks recebidos: segredo na URL, validação de payload e conferência na API antes de qualquer efeito externo.
- Isolamento entre clientes: nunca confiar só no `workspace_id`/`agentId` do webhook; validar contra o cadastro de clientes.
- LGPD: minimizar dados pessoais, respeitar retenção, mascarar dados pessoais em logs.

## 8. Documentação e continuidade

Ao **iniciar** uma sessão: ler este arquivo, `CLAUDE.md` (se aplicável), as regras em `.claude/rules/`, depois `docs/project/PROJECT_STATUS.md`, `IMPLEMENTATION_PLAN.md`, `ARCHITECTURE.md` e `DECISION_LOG.md`; verificar `git status`/`git log`; confirmar qual atividade está autorizada.

Ao **encerrar** uma interação: atualizar `PROJECT_STATUS.md`, `CHANGELOG.md` e, se houver, `DECISION_LOG.md`/catálogos; registrar testes e pendências; informar o próximo passo.

Estados permitidos: Não iniciado · Em investigação · Planejado · Em desenvolvimento · Em testes · Em homologação · Aguardando aprovação · Bloqueado · Concluído.

Nunca marcar como concluído algo que não foi testado. Não depender só do histórico da conversa.
