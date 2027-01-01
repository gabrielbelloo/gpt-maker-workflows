# Changelog

## 2027-01-01 — Automação 9: versão 2 do rascunho medida com o analista real
- Com autorização: 16 casos fictícios com `knowledge_draft` v2, 16 certos, 16 créditos. Nos 13 casos comuns às duas rodadas, a v1 acertou 10 e a v2, 13.
- A v2 passa a ser a versão recomendada no `RUNBOOK.md` para a ativação; `knowledge_cluster` segue na v1.

## 2027-01-01 — Automação 9: teste com o analista real
- Com autorização: 18 casos fictícios (`GPTM | TREINADOR | TESTES | CONHECIMENTO REAL`) com as instruções v1, 14 certos, 18 créditos. Um caso ficou sem resposta porque o GPT Maker não guardou uma das partes; a proteção da D-077 descartou a análise incompleta.
- `knowledge_draft` v2: página pública não é texto do agente, e a confiança não cai quando a resposta é parcial. Ainda não medida; o teste real passou a rodar só os rascunhos, com 16 casos.

## 2027-01-01 — Automação 9: fábrica de conhecimento (Fase 7, D-083)
- Migração `0019` (`unanswered_questions`, `question_groups`, `knowledge_suggestions`, `knowledge_sources`, `knowledge_texts`, funções de agrupamento e de busca e o assunto `question_group` em `analysis_jobs`), aplicada no banco local depois de backup.
- `GPTM | TREINADOR | CONHECIMENTO | FONTES`, `| REGISTRO` e `| SUGESTAO`, não ativados: páginas públicas e textos do agente lidos uma vez por semana, perguntas `onLackKnowLedge` agrupadas, causa e rascunho com fontes, aba "Perguntas sem resposta". Todo treinamento passa pela aba "Aprovações".
- Tarefas `knowledge_cluster` e `knowledge_draft` v1 em `workflows/prompts/`.
- `GPTMAKER | CLIENTE` aceita `POST /v2/agent/{agentId}/trainings`, só por ação aprovada e só texto; a retenção apaga as perguntas após 12 meses. **As versões ativas no n8n ainda não têm isso.**
- `GPTM | TREINADOR | TESTES | CONHECIMENTO REAL` pronto e não executado: 18 casos fictícios para o analista real, com autorização.
- `build.py`: `@@include-web-falso:…@@` testa a leitura de páginas sem rede. `db/pg.py`: `GPTM_DB_KEEP_OPEN=1` reaproveita uma conexão por linha de execução e deixa as suítes de banco cerca de 5 vezes mais rápidas.

## 2027-01-01 — Automação 24: teste com o analista real
- Com autorização: 16 agentes fictícios (`GPTM | TREINADOR | TESTES | AUDITOR REAL`), 15 certos, 16 créditos. Instruções mantidas na v1.
- Docker fechado até as 16h03: a coleta de créditos das 08h00 não rodou em 2026-12-31 nem em 2027-01-01. O consumo desses dias é relido na próxima coleta; o saldo diário deles fica sem registro.

## 2026-12-31 — Automação 24: auditor de agentes (Fase 7, D-082)
- Migração `0018` (`agent_snapshots`, `audit_recommendations` e o assunto `agent` em `analysis_jobs`), aplicada no banco local depois de backup.
- `GPTM | TREINADOR | AUDITOR | ANALISE` e `| RECOMENDACOES`, não ativados: leitura semanal de cada agente (só `GET`), regras fixas, recomendações na aba "Auditoria de agentes" e situação de cada agente em "Agentes verificados". Nada é alterado no GPT Maker.
- Tarefa `agent_audit` v1 em `workflows/prompts/` e gatilho `agent_changed` no agendamento: a IA só lê o agente quando os textos mudam.
- `GPTM | TREINADOR | TESTES | AUDITOR REAL` pronto e não executado: 16 agentes fictícios para o analista real, com autorização.
- API: paginação de intenções e treinamentos confirmada; conteúdo de site, vídeo e documento e regras de transferência não podem ser lidos.

## 2026-12-31 — Automação 8: origem e conversão (Fase 6, D-081)
- `GPTM | ESTRATEGICO | ORIGEM | RELATORIO`, não ativado: contatos novos por mês de chegada, com origem informada pelo GPT Maker, anúncio, canal, agente, comportamento e resultado marcado por pessoa. Aba "Origem dos contatos" em `sheets.js`.
- Sem migração: a tabela `contact_origins` e o workflow `ATRIBUICAO`, previstos na Fase 1, não foram necessários.
- Com isso, as cinco automações do módulo Estratégico estão construídas.

## 2026-12-31 — Automação 21: alerta antecipado de churn (Fase 6, D-080)
- Migração `0017` (casos de churn em `cases`, com `last_signal_at` e os status `lost` e `expired`; `case_changes.severity`), aplicada no banco local depois de backup.
- Tarefa `churn` v1 em `workflows/prompts/`; o analista recebe os últimos 30 dias da conversa. A tarefa pode ter o próprio `idle_minutes` no agendamento.
- `GPTM | ESTRATEGICO | CHURN | AVALIACAO`, não ativado: risco por pessoa com pontos fixos, alerta de risco alto ao responsável e aba "Retenção de clientes" em `sheets.js`. Nenhuma mensagem ao cliente.
- Com autorização: 20 conversas fictícias no analista real (`GPTM | ESTRATEGICO | TESTES | CHURN REAL`), 19 certas, 20 créditos. Instruções mantidas na v1.

## 2026-12-31 — Automação 7: voz do cliente (Fase 6, D-079)
- Migração `0016` (`voc_categories`, `voc_items` e a visão `voc_mentions`), aplicada no banco local depois de backup.
- Tarefa `voc` v1 em `workflows/prompts/`; gatilho novo `conversation_daily` no agendamento: uma análise por conversa e por dia. A tarefa pode ter o próprio `max_message_age_hours`, para ler o histórico.
- `GPTM | ESTRATEGICO | VOC | CLASSIFICACAO` e `| RELATORIO`, não ativados; abas "Categorias", "Voz do cliente" e "Falas de clientes" em `sheets.js`.
- A retenção apaga resumo e trecho das falas depois de 12 meses. **A versão ativa ainda é a anterior.**
- Com autorização: 16 conversas fictícias no analista real (`GPTM | ESTRATEGICO | TESTES | VOC REAL`), 15 certas, 16 créditos. Instruções mantidas na v1.

## 2026-12-31 — Automação 18: gargalos operacionais (Fase 6, D-078)
- Migração `0015` (`messages.notification_type` e `attendants`), aplicada no banco local depois de backup.
- `GPTM | ESTRATEGICO | GARGALOS | INDICADORES`, não ativado: 1ª resposta, espera por pessoa, duração e transferências por dia, alerta acima do p90 de 4 semanas e aba "Gargalos".
- `SINCRONIZACAO | WORKSPACE` passa a guardar o tipo das notificações da conversa e o nome de quem atende; a retenção apaga o nome depois de 12 meses. **As versões ativas ainda são as anteriores.**
- Descoberto na API: as notificações dizem quando houve pedido de pessoa e quem assumiu; `transferAt` é a última vez que alguém assumiu, não o pedido.
- Corrigido na automação 4 (não ativada): transferência em que ninguém assumiu não era reconhecida pela API, e assumir sem escrever contava como resposta.

## 2026-12-31 (UTC) — Automação 4 medida com a conversa inteira
- Com autorização: `GPTM | CORE | GPTMAKER | CLIENTE` republicado (cerca de 20 s fora do ar, nenhuma falha registrada) e teste real repetido: 20 de 20 atendimentos fictícios, 20 créditos.

## 2026-12-30 — Conversas longas no analista (D-077)
- Com autorização, no analista do sandbox: 20 textos guardados com `add-message` (0 crédito) e 4 análises (4 créditos). A IA leu conversas de 3 e de 12 partes por inteiro.
- `ANALISTA | CHAMADA`: pedido acima de 4.000 caracteres vai em partes; parte que falha anula a resposta. `GPTMAKER | CLIENTE`: aceita `add-message` só para analista e recusa texto acima de 4.196 caracteres. **A versão ativa do cliente ainda é a anterior.**
- `GPTM | CORE | TESTES | PARTES` e, no teste real da automação 4, duas conversas longas.

## 2026-12-30 — Teste real da automação 4 e limite de tamanho do analista
- Com autorização: 18 atendimentos fictícios no analista real, 17 certos, 18 créditos.
- Descoberto que o GPT Maker corta o pedido em 4.196 caracteres, sem aviso, e a IA não vê o fim da conversa (5 dos 18). **Impede ativar as automações 1, 2, 4 e 16** até ser resolvido. Registrado no `API_CATALOG.md`; nenhum código alterado.

## 2026-12-30 — Automação 4: problemas não resolvidos (Fase 5, D-076)
- Migração `0014` (`cases` e `case_changes`), aplicada no banco local.
- Tarefa `unresolved` v1 em `workflows/prompts/`; o analista recebe os atendimentos da pessoa nos 7 dias anteriores.
- `GPTM | ATENDENTE | NAO RESOLVIDOS | ANALISE` e `| RESUMO`, não ativados; abas "Não resolvidos" e "Resumo de não resolvidos" em `sheets.js`.
- `analysis-schedule.sql`: atendimento encerrado só é analisado depois que a sincronização leu a conversa até o fim, e um por vez em cada conversa. O `ANALISTA | EXECUTOR` não está ativo.
- Retenção apaga também assunto, justificativa e trechos dos casos.
- Testes: 212/212 unitários, 11/11 de banco e 10/10 no n8n, sem envio nem chamada externa. Regressões de banco e n8n sem falha. Teste com o analista real preparado (`GPTM | ATENDENTE | TESTES | NAO RESOLVIDOS REAL`), não executado.

## 2026-12-30 — Correção na automação 2: nova tentativa da análise
- Quando a IA falhava por instabilidade, a fila criava outra análise, mas o recuperador marcava a retomada como falha e descartava a resposta seguinte (crédito gasto à toa). Agora `recovery-jobs.sql`, `recovery-apply.sql` e `recovery-cancel.sql` seguem a análise mais nova da conversa. O workflow nunca esteve ativo: nenhum dado foi afetado.

## 2026-12-30 — Automação 2: recuperador de oportunidades (Fase 4, D-075)
- Migração `0013` (`recovery_attempts`, `contact_opt_outs`, visão `chat_people`, `external_actions.cancel_if_customer_after` e situação `cancelled`), aplicada no banco local.
- Tarefa `recovery_draft` v1 em `workflows/prompts/`; o analista recebe também a data de hoje.
- `GPTM | VENDEDOR | RECUPERADOR | SELECAO`, não ativado; aba "Recuperação" em `sheets.js`.
- `ACAO | EXECUTOR` relê a conversa na API antes de enviar mensagem que perde o sentido se o cliente responder, e nenhuma automação envia para quem pediu para não ser contatado. **A versão ativa ainda é a anterior** (republicar exige autorização e vem antes de ativar o recuperador).
- `build.py`: `@@include-cliente-falso:…@@` testa workflows com a API do GPT Maker trocada por respostas fictícias.
- Retenção apaga também rascunhos e trechos de pedidos de não contato.
- Testes: 203/203 unitários, 18/18 de banco, 10/10 e 8/8 no n8n, sem envio nem chamada externa.
- Com autorização: 15 conversas fictícias no analista real (`GPTM | VENDEDOR | TESTES | RECUPERADOR REAL`), 15 certas, 15 créditos.

## 2026-12-30 — Automação 16: registro comercial (Fase 4, D-074)
- Migração `0012` (`commercial_fields`, `commercial_field_changes`, `commercial_suggestions`), aplicada no banco local.
- Tarefa `crm_extract` v1, agendada só com oportunidade aberta (gatilho novo `opportunity_open`); o analista recebe também o registro atual.
- `GPTM | VENDEDOR | CRM AUTOMATICO | EXTRACAO`, não ativado; aba "CRM" em `sheets.js`. `decisions.js` aceita decisão com valor digitado e aviso do que falta.
- Retenção apaga também valores e trechos do registro comercial. **As versões ativas ainda são as anteriores** (republicar exige autorização).
- Testes: 189/189 unitários, 13/13 de banco e 10/10 no n8n, sem chamada externa.
- Com autorização: 14 conversas fictícias no analista real (`GPTM | VENDEDOR | TESTES | CRM REAL`), 13 certas. Custo de 1 crédito por análise confirmado depois da retirada da ação de inatividade.

## 2026-12-30 — Automação 1: radar de intenção de compra (Fase 4, D-073)
- Migração `0011` (`opportunities`, `opportunity_signals`, `opportunity_changes` e `analysis_jobs.consumed_at`), aplicada no banco local.
- Tarefa `intent` v1 em `workflows/prompts/`. O analista recebe os produtos do cliente e o dia de cada mensagem, e só aceita evidência do cliente nessa tarefa.
- `GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE`, não ativado; aba "Oportunidades" em `sheets.js`.
- Decisões em planilha viram código comum (`core/src/decisions.js`); a identidade passa a usá-lo, sem mudar de comportamento.
- Retenção apaga também o valor e o trecho dos sinais. **A versão ativa ainda é a anterior** (republicar exige autorização).
- Testes: 174/174 unitários, 16/16 de banco e 10/10 no n8n, sem chamada externa.
- Com autorização: 18 conversas fictícias no analista real com as instruções v1, 16 certas; 22 com a v2, 20 certas. A v2 é a versão a usar.
- Encontrada uma ação de inatividade no analista, criada em 28/12 fora do projeto, que dobra o custo das análises. Retirada com autorização (`PUT /v2/agent/{agentId}/idle-actions`) e conferida por `GET`.

## 2026-12-30 — Automação 15: identidade única (Fase 4, D-072)
- Migração `0010` (`identity_links`, `identity_reviews`, `identity_link_changes`), aplicada no banco local.
- Módulo `workflows/vendedor/` com `IDENTIDADE | VINCULO`, não ativado; aba "Identidade" em `sheets.js`.
- Testes: unitários 146/146, banco 11/11 e n8n 10/10 com Google falso.
- Com autorização: `IDENTIDADE | VINCULO` ativado; `APROVACAO | LEITURA` e `CREDITOS | RELATORIO` republicados (aba nova em `sheets.js`). Os 12 workflows ativos conferidos iguais ao repositório.
- Renovação automática do acesso ao Google confirmada; Fase 2 concluída.

## 2026-12-30 — Planilha com o Google real (2.6b, D-071)
- Credencial do Google Sheets criada pelo usuário (app em modo pessoal). Planilha do sandbox criada pelo novo `GPTM | CORE | PLANILHA | CRIAR`; id na versão 5 da configuração, só no banco local.
- Teste real `GPTM | CORE | TESTES | PLANILHA REAL`: 9/9 (execução 3982). Nada ativado.
- Aba "Créditos" com a primeira linha real: semana de 21 a 27/12, 234 créditos.
- Coleta de créditos: primeiro disparo agendado confirmado (08h00), com 2 alertas de anomalia enviados.
- Com autorização: `APROVACAO | LEITURA` e `CREDITOS | RELATORIO` ativados e `ERROS | TRATAMENTO` republicado. Os 11 workflows ativos conferidos iguais ao repositório; 1ª leitura agendada sem falha.

## 2026-12-29 — Planilha: aprovações e relatório semanal (2.6b, D-070)
- Novos, não ativados: `GPTM | CORE | SAIDA | SHEETS` e `GPTM | CORE | APROVACAO | LEITURA`. `CREDITOS | RELATORIO` passa a gravar uma linha por semana e a verificar todo dia às 08h30.
- `build.py`: `@@include-google-falso:…@@` roda nos testes o workflow versionado sem rede. `error-handler.js` lê a classe das falhas `SHEETS` (a versão ativa do tratamento de erros ainda é a anterior).
- Testes: 129/129 unitários, 7/7 e 10/10 de banco, 8/8 (execução 2458) e 8/8 (execução 2490) no n8n. Nada foi testado com o Google real.

## 2026-12-29 — Canal de alertas e retomada após parada
- Alertas passam a usar o canal Z_API `teste` (D-068): configuração do sandbox na versão 3 (`db/seeds/0003_sandbox_alert_channel.sql`).
- Analista restaurado, com autorização: `PUT` de configurações (modelo e lembrete) e `PUT` do canal do widget (sem agente) e `PUT` do agente (comportamento); agente e configurações iguais ao retrato de 22/12, conferido por GET.
- Telefone do modo sombra gravado na configuração versão 4 (só no banco local). Caminho do alerta testado de novo, sem envio: 8/8 no n8n, 10/10 de banco, 31/31 unitários.
- Com autorização: cliente CORE com escritas por ação publicado, `ACAO | EXECUTOR` ativado e 1º alerta real enviado pelo Z_API (`start-conversation` → 200, `success: true`); recebimento confirmado pelo usuário.
- Postgres e n8n religados (parados desde 2026-12-23) e com reinício automático (D-069).
- Correção na coleta de créditos: depois de uma parada longa, os agentes eram tratados como apagados e não eram lidos. Testes: 6/6 de banco, 116/116 unitários. Com autorização, republicada; versão ativa conferida.
- Primeira anomalia real: 28/12, 154 créditos. O alerta foi recusado e registrado como falha (`no_recipients`), como previsto sem telefone definido. Detalhe: na mensagem da falha, a data aparece mascarada como `[telefone]`.

## 2026-12-22 — Automação 14: consumo de créditos (D-067)
- Migração `0009` (`credit_balance_snapshots`, `daily_credit_usages`); módulo `workflows/estrategico/` com `CREDITOS | COLETA` e `CREDITOS | RELATORIO`, não ativados.
- Com autorização: `CREDITOS | COLETA` ativada (versão ativa conferida no n8n). `RELATORIO` segue inativo.
- Testes: 116/116 unitários, 5/5 de banco, 7/7 no n8n (execução 2043) e leitura real do sandbox (execução 2058; soma igual à da API).

## 2026-12-22 — Contrato real dos webhooks (2.8, D-065)
- 23 amostras reais dos 6 eventos, anonimizadas em `tests/fixtures/webhooks/real/`; campos iguais aos da referência.
- Correção: `onTransfer` e `onLackKnowLedge` (sem data nem ID) deduplicados só em janela de 10 minutos; mensagens internas do agente não entram mais em `messages`.
- Testes: 97/97 unitários, 9/9 de banco da ingestão, 25/25 no n8n (execução 1815). Com autorização, `INGESTAO | WEBHOOK` e `INGESTAO | NORMALIZACAO` republicados (código novo conferido na versão ativa).
- Mais 21 amostras (foto, áudio, 2ª transferência, 2º encerramento): mensagens internas já não são gravadas; links de anexo são públicos (D-066); encerramento automático após 10 minutos.
- Transferência repetida com corpo idêntico entrou como evento novo (evento real, 11 min depois): D-065 confirmada. 2.8 concluído.
- Captura encerrada: canal, webhooks e configuração do analista como antes; túnel parado.
- Retenção: 1ª execução agendada às 20:17 UTC, com sucesso e sem nada a apagar.

## 2026-12-22 — Retenção: telefone no identificador do chat (D-064)
- Migração `0008` e `retention-chats.sql`: chats sem atividade há 12 meses têm o telefone do `chat_id` trocado por código aleatório em todas as tabelas; caminho das ações antigas também.
- Testes: 8/8 de banco, 7/7 no n8n (execução 1771), demais suítes sem regressão.
- Com autorização: `GPTM | CORE | MANUTENCAO | RETENCAO` ativado (prévia real antes: 0 em todas as tabelas).
- 2.8: primeiro `onFinishInteraction` real recebido, com os 19 campos da referência.

## 2026-12-22 — Incremento 2.8 (captura com o analista)
- Com autorização: canal `teste` vinculado ao analista e 6 webhooks configurados, temporariamente (D-063); transferência para humano ligada no analista durante a captura. Nenhum evento real recebido até então.
- Primeiros 5 `onNewMessage` reais: contrato conferido no WEBHOOK_CATALOG; ferramenta de amostras ajustada aos formatos reais (4 testes).
- Correção da D-061: o `chat_id` do WhatsApp contém o telefone, então a anonimização está incompleta.
- Docker parou de novo; Postgres, n8n, proxy e túnel religados. Endereço novo do túnel levou 4 min para entrar no DNS (RUNBOOK).

## 2026-12-21 — Incremento 2.8 (captura, com autorização)
- Túnel público restrito (nginx + cloudflared, perfil `tunnel`) na branch `feat/gptm-webhook-tunnel` da stack; só o caminho da ingestão passa.
- Segredo do sandbox gerado; `GPTM | CORE | INGESTAO | WEBHOOK` publicado e `GPTM | CORE | INGESTAO | NORMALIZACAO` ativo; recepção validada pelo túnel.
- Achado: o n8n 3.6.6 prefixa o caminho do webhook com o `webhookId` do node; documentação corrigida.
- Bloqueio: criar o agente de laboratório falhou por limite de agentes do plano (`AGENTS_LIMIT_REACHED`); webhooks ainda não configurados. D-062.

## 2026-12-21 — Incremento 2.8 (preparação)
- Leitura: o sandbox não tem webhook configurado e o canal `teste` (Z_API) está sem agente; plano de captura em 10 passos no WEBHOOK_CATALOG.
- `tests/tools/webhook_samples.py`: amostras de `inbound_events` → fixtures anonimizadas + comparação de campos com a referência (3 testes).

## 2026-12-21 — Retenção: anonimização de contatos (decisão do usuário)
- Migração `0007_retention_contacts`: índices de varredura de contatos e de eventos de atendimento.
- `GPTM | CORE | MANUTENCAO | RETENCAO` anonimiza nome, telefone e e-mail de contatos sem atividade há 12 meses e apaga o `contextId` de eventos de atendimento antigos; linhas e IDs ficam. `chats.context_id` fica (parte do `chat_id` em chats de API; limitação na D-061, apontada pela revisão).
- Testes: 6/6 de banco, 6/6 no n8n, 5/5 unitários; prévia real só leitura: nada vencido.

## 2026-12-21 — Fase 2, incremento 2.7
- Migração `0006_retention`: `purged_at`, índices de varredura por data, trigger que impede regravar texto expurgado de mensagem, `maintenance_runs` (contagens).
- `GPTM | CORE | MANUTENCAO | RETENCAO` (de hora em hora, não ativado): apaga o conteúdo com mais de 12 meses e mantém as linhas; falhas antigas apagadas; nunca menos de 12 meses; itens abertos além do prazo geram aviso diário.
- Revisão do `workflow-reviewer` aplicada. Decisões D-059 e D-060; decisão pendente sobre contatos.
- Testes: 5 unitários, 6 de banco, 5/5 no n8n; prévia real só leitura: nada vencido.

## 2026-12-21 — Fase 2, incremento 2.6a
- Migração `0005_external_actions`: toda escrita externa com chave de idempotência, pedido exato, aprovação e desfecho.
- `GPTM | CORE | SAIDA | ALERTA` (alertas como ações aprovadas pela política, deduplicados, limite por hora, modo sombra) e `GPTM | CORE | ACAO | EXECUTOR` (uma ação por vez, nunca repete escrita; incerto → `uncertain`). Nada publicado ou ativado.
- Cliente CORE: escrita por `action_id` com marcação atômica `sending` (só uma chamada envia), modo sombra conferido no envio, chat do workspace; versão nova não publicada.
- Decisões humanas por `action-decide.sql` com código de conferência (leitura da planilha no 2.6b).
- Revisão do `workflow-reviewer` aplicada. Decisões D-056 a D-058; 2.6 dividido em 2.6a/2.6b.
- Testes: 90 unitários, 10 de banco das ações, 8/8 no n8n sem HTTP.

## 2026-12-21 — Incremento 2.5 concluído
- Com autorização do usuário: versão nova de `GPTM | CORE | GPTMAKER | CLIENTE` (conversa com o agente analista) publicada no n8n local.
- Testes reais: leituras 8/8, sincronização 9/9 e analista real 5/5 (1 chamada, válida na primeira, 5,1 s).
- Docker parou de novo; Postgres e n8n religados. Registro de falha proposital do teste do cliente apagado.

## 2026-12-19 — Fase 2, incremento 2.5 (desenvolvimento)
- Migração `0004_analysis`: `analysis_jobs` (fila), `analyst_runs` (cada chamada) e `tenants.analysis_host`; seed `0003` marca o sandbox como workspace de análise.
- `GPTM | CORE | ANALISTA | EXECUTOR` (agenda as tarefas configuradas com espera de ociosidade, teto de 3 simultâneas, um job por vez com gravação imediata, presos encerrados e registrados) e `GPTM | CORE | ANALISTA | CHAMADA` (prompt versionado + transcrição com IDs curtos, validação de JSON, schema e evidência literal, uma nova chamada). Nenhum publicado ou ativado.
- Cliente CORE: única escrita permitida, a conversa com agente analista (D-053); versão nova não publicada.
- Prompts versionados em `workflows/prompts/` (só `teste_infra`), embutidos pelo `build.py`.
- Revisão do `workflow-reviewer` aplicada (evidência pelo protótipo, presos sem registro, gravação por job, teto global, corrida no `retry`, workspace de análise, mascaramento). Decisões D-053 a D-055.
- Ocorrência: importar o cliente o despublicou; a versão da `main` foi republicada antes da sincronização seguinte. RUNBOOK corrigido.
- Testes: 31 do analista + 19 do cliente, 9 de banco, 10/10 no n8n sem HTTP; teste real pendente de autorização.

## 2026-12-19 — Fase 2, incremento 2.4
- Migração `0003_inbound_events`: `inbound_events` (bruto + fila) e `interaction_events`.
- `GPTM | CORE | INGESTAO | WEBHOOK` (segredo por cliente, agente e workspace conferidos, deduplicação, respostas 200/400/403/404) e `GPTM | CORE | INGESTAO | NORMALIZACAO` (varredura por minuto, um evento por vez, espera crescente). Nenhum publicado ou ativado.
- Fixtures fictícias de webhook em `tests/fixtures/webhooks/` (contrato real continua pendente).
- Revisão do `workflow-reviewer` aplicada: evento venenoso isolado, caminho de falha do lote corrigido, recusas limitadas a 1×/hora, limpeza de NUL e surrogates, status só avança, cabeçalhos por lista permitida. Decisões D-051 e D-052.
- Testes: 11 unitários, 8 de banco, 25/25 no n8n; testes antigos de banco generalizados para novas migrações.

## 2026-12-19 — Sincronização ativada
- Com autorização do usuário: publicado `GPTM | CORE | SINCRONIZACAO | WORKSPACE` e ativado `GPTM | CORE | SINCRONIZACAO | API` no n8n local (leitura GET de hora em hora do sandbox; grava só no `gptm_intel`).
- RUNBOOK: como parar o agendador e conferir a última sincronização.

## 2026-12-18 — Fase 2, incremento 2.3
- Migração `0002_conversations`: `contacts`, `chats`, `messages`, `interactions`, `sync_locks`.
- `GPTM | CORE | SINCRONIZACAO | WORKSPACE` (por cliente, com trava, mensagens em lotes, espera crescente para chats com falha) e `GPTM | CORE | SINCRONIZACAO | API` (agendador de hora em hora; não ativado).
- Cliente CORE: `stop_when`, `max_empty_pages`, `ref` e `ended_by`; nova versão publicada no n8n local.
- Achados da API registrados no catálogo: ID de chat `public-api-<agente>-<contextId>`; páginas vazias no meio das mensagens; agentes e canais paginam.
- Revisão do `workflow-reviewer` aplicada. Decisões D-048 a D-050.
- Testes: 33 unitários, 27 de banco, 9/9 no sandbox.

## 2026-12-18 — Publicação dos subworkflows CORE
- Publicados no n8n local, com autorização do usuário: `GPTM | CORE | GPTMAKER | CLIENTE` e `GPTM | CORE | ERROS | TRATAMENTO`.
- Novo teste `GPTM | CORE | TESTES | FALHA PROPOSITAL`: chamada por ID e disparo automático do tratamento de erros confirmados. Error Workflow do chamador pelo CLI falha (limitação do n8n 3.6.6), a verificar com gatilho real.

## 2026-12-18 — Fase 2, incremento 2.2
- Credenciais `GPTM | GPT Maker | sandbox` e `GPTM | Postgres | gptm_intel` no n8n local (`workflows/tools/import_credentials.py`).
- Subworkflow `GPTM | CORE | GPTMAKER | CLIENTE` e Error Workflow `GPTM | CORE | ERROS | TRATAMENTO`, gerados de modelos + JS testado (`workflows/tools/build.py`).
- Configuração v2 do sandbox com `gptmaker.credential_key`.
- Revisão do `workflow-reviewer` aplicada: cliente só de leitura, sem seguir redirecionamentos, erros sem corpo da resposta e mascarados, falhas associadas ao cliente, sem dados crus em execuções salvas.
- 20 testes unitários e 2 workflows de teste (8/8 no sandbox; 2/2 no tratamento de erros). Decisões D-044 a D-047.

## 2026-12-18 — incremento 2.2 (início)
- Comando da tarefa agendada do backup no RUNBOOK (usuário cria depois).
- Levantamento do n8n 3.6.6 para credenciais e cliente da API registrado no status.

## 2026-12-18 — Fase 2, incremento 2.1
- Fase 1 aprovada; Fase 2 iniciada.
- `db/migrate.py` (aplicar, reverter, status com checksum), `db/seed.py`, `db/backup.py` (backup e teste de restauração).
- Migração `0001_core_base`: `tenants`, `tenant_configs`, `agents`, `channels`, `sync_watermarks`, `processing_failures`; aplicada no `gptm_intel`.
- Sandbox cadastrado como cliente com a configuração do piloto (modo sombra ligado).
- 14 testes de banco; backup e restauração conferidos. Tabelas do `DATA_MODEL.md` renomeadas para o plural.

## 2026-12-18 — decisão sobre o momento da análise
- D-040: análise após 15 min sem mensagem nova; automação 4 no fim do atendimento.

## 2026-12-18 — decisão sobre o analista
- D-039: analista no sandbox durante o piloto; por cliente-chave, escolha na entrada do cliente.

## 2026-12-18 — planejamento da Fase 1
- `PHASE1_REPORT.md`: diagnóstico, inventário, viabilidade das 13 automações, integrações, dependências, riscos e decisões pendentes.
- `ARCHITECTURE.md`, `DATA_MODEL.md`, `IMPLEMENTATION_PLAN.md` e `TEST_STRATEGY.md` com a proposta detalhada.
- Fatos novos da API: chamadas ao analista criam chat e atendimento `API`; listagens ordenadas permitem leitura incremental; origem e "não soube responder" só por webhook; "humano assumiu" não configurável pela API.

## 2026-12-18 — canal de alertas recriado
- `GPTM | ALERTAS` recriado via `POST /v2/workspace/{id}/create-channel` (WhatsApp não oficial, sem agente), conferido por GET; aguarda conexão do número.
- `GET /v2/channel/{id}/qr-code` num canal ainda não conectado responde `Instance not found`.

## 2026-12-18 — widget e rodada 6
- Widget "Chat do site - Gabriel Modas" desvinculado do agente analista via `PUT /v2/channel/{id}` (`agentId: null`), conferido por GET.
- Rodada 6 do Grill registrada (fictícios no sandbox, ~50 casos reais rotulados na homologação) e Z_API "teste" como canal de testes.
- Constatado: o canal `GPTM | ALERTAS` não existe mais e o Z_API "teste" está sem agente (mudanças externas ao agente).

## 2026-12-18 — benchmark de modelos do analista
- Carlito convertido em agente analista de teste (backup local; treinamentos removidos) e fixado em `GPT_6_LUNA`.
- 15 modelos testados em 2 rodadas (12 + 14 casos fictícios); relatório em `tests/reports/2026-12-18-analyst-model-benchmark.md`.
- Limitações confirmadas: `contextId` > 52 caracteres falha com HTTP 200 + `success:false`; GPT-5 Mini, Sabiá 3.1 e Qwen 2.5 Max devolvem mensagem vazia; custo cobrado = `billing.md`.

## 2026-12-17 — PoC do analista (preparação)
- Rodada 5 do Grill registrada (sandbox, benchmark multi-provedor, canal de alertas).
- Canal `test` renomeado para `GPTM | ALERTAS` via API.
- Casos fictícios rotulados (12, três tarefas) e script do benchmark em `tests/poc/analyst-benchmark/`.
- Criação do agente de teste falhou: limite de 1 agente no plano TRIAL.

## 2026-12-17 — leitura da conta GPT Maker
- 13 endpoints GET confirmados por teste; estruturas reais sem valores em `tests/fixtures/gptmaker/response-shapes-2026-12-17.json`.
- Fatos: workspace TRIAL com 608 créditos, 1 agente, 4 canais (sem Cloud API), nenhum webhook configurado, 4 chats / 8 atendimentos.
- Decisões do Grill reabertas (rodada 5): workspace piloto, créditos, dados de homologação, canal de alertas.

## 2026-12-17 — n8n 3.6.6 e WAHA
- Backup completo dos volumes da stack; n8n atualizado de 2.18.4 para 3.6.6 após ensaio numa cópia; community nodes carregando com `N8N_UNVERIFIED_PACKAGES_ENABLED=true`.
- WAHA no ar, fixado em 2026.9.2, protegido por chave e senha; credencial `WAHA account` do n8n atualizada.
- Branch `chore/gptm-local-hardening` enviado e mesclado na `main` do `n8n-waha-local`.

## 2026-12-17 — node GPT Maker
- `@gptmaker/n8n-nodes-gptmaker@1.0.5` instalado no n8n local 2.18.4; carregamento e 42 operações confirmados; lacunas (start-conversation, mensagens do atendimento) registradas no API_CATALOG.

## 2026-12-17 — Fase 1 (investigação), parte 1
- Repositório `n8n-waha-local`, branch local `chore/gptm-local-hardening`: alteração pendente do dono commitada como estava; `.gitignore`/`.env.example`; portas em 127.0.0.1, Postgres em 5434; imagens fixadas nas versões locais; WAHA com API key e senhas.
- Stack: Postgres e n8n no ar; WAHA e Redis parados.
- Banco `gptm_intel` e papel `gptm_intel` criados; credenciais em `.env` (ignorado).
- Inventário do n8n (versão, community nodes, workflows, credenciais) registrado no RUNBOOK.
- Pesquisa: n8n estável 3.6.6; variáveis de segurança do WAHA.

## 2026-12-16
- Skills de terceiros `grill-me` e `grilling` (mattpocock/skills, commit `0cf239c`) instaladas em `.claude/skills/`, com origem em `VENDORED.md`.
- Entrevista Grill Me (4 rodadas) concluída e confirmada pelo usuário.
- `.gitignore` para `.env`; `.env.example`.
- `AGENTS.md` (instruções compartilhadas) e `CLAUDE.md` (importa `AGENTS.md` + instruções do Claude Code).
- Regras em `.claude/rules/`: segurança, engenharia, integrações com APIs (sempre); workflows n8n, dados/SQL, testes, documentação (por caminho).
- Skills do projeto: `gptmaker-api-investigation`, `webhook-contract-validation`, `n8n-workflow-engineering`, `integration-testing`, `ai-quality-assurance`, `technical-review`.
- Subagentes: `gptmaker-docs-researcher`, `workflow-reviewer` (somente leitura).
- Documentação inicial em `docs/project/` com apenas fatos confirmados e pendências marcadas.
