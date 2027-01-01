# Status do projeto

Última atualização: 2027-01-01

## Fase atual
**Fase 7 — Treinador: Em desenvolvimento** (autorizada em 2026-12-31, uma automação por vez; a 24 e a 9 construídas, não ativadas). **Fase 6 — Estratégico: Em desenvolvimento** (autorizada em 2026-12-31, uma automação por vez; a 18, a 7, a 21 e a 8 construídas, não ativadas). **Fase 5 — Atendente: Em desenvolvimento** (autorizada em 2026-12-30; a 4 construída, não ativada). **Fase 4 — Vendedor: Em desenvolvimento** (autorizada em 2026-12-30; as quatro automações construídas, só a 15 ativa). **Fase 3 — Automação 14: Em testes** (autorizada em 2026-12-22). **Fase 2: Concluída** em 2026-12-30, com o agendamento do backup pendente do usuário (2.1).
Fase 1 aprovada pelo usuário em 2026-12-18 ([PHASE1_REPORT.md](PHASE1_REPORT.md)). Incrementos 2.1 (banco base), 2.2 (credenciais, cliente da API, tratamento de erros) 2.3 (conversas e sincronização pela API) e 2.4 (ingestão e normalização de webhooks, com fixtures) concluídos e testados. 2.5 (agente analista) concluído e testado, inclusive com o analista real do sandbox. 2.6a (ações externas) concluído com testes sem HTTP; 2.6b depende de configuração do usuário.

## Etapas da primeira execução

| Etapa | Estado |
|---|---|
| 1. Instalar Grill Me | Concluído |
| 2. Entrevista | Concluído |
| 3. Confirmação do entendimento | Concluído (2026-12-16) |
| 4. Arquivos de contexto | Concluído — carregamento de `CLAUDE.md`, `AGENTS.md`, regras, skills e subagentes confirmado na sessão de 2026-12-17 |
| 5. Investigação do ambiente | Concluído (pendentes: amostras de webhook e dados reais, dependentes de autorização e token) |
| 6. Planejamento | Concluído (2026-12-18) |
| 7. Aprovação do plano | Concluído (2026-12-18) |

## Investigação — progresso

| Item | Estado | Onde |
|---|---|---|
| Stack local ajustada e no ar (Postgres, n8n) | Concluído | RUNBOOK |
| Versões (n8n 3.6.6, PG 18.3, Redis 8.6.2, WAHA 2026.9.2) | Concluído | RUNBOOK |
| Inventário n8n (workflows, credenciais, community nodes) | Concluído | RUNBOOK |
| Banco `gptm_intel` | Concluído (login testado) | RUNBOOK |
| Node GPT Maker no n8n | Concluído — 1.0.5 instalado e carregado; 42 operações confirmadas | API_CATALOG |
| Atualização do n8n para 3.6.6 | Concluído (backup + ensaio + atualização) | RUNBOOK |
| WAHA no ar e protegido | Concluído; sessão WhatsApp desconectada | RUNBOOK |
| Leitura da conta GPT Maker | Concluído (13 endpoints GET confirmados) — fatos reabrem decisões (rodada 5 do Grill) | API_CATALOG, GRILL_DECISIONS |
| PoC do analista IA | **Concluído** — GPT Maker viável como provedor; 15 modelos em 2 rodadas (26 casos fictícios); recomendado `GPT_6_LUNA` (100%/100%, 1 crédito) | tests/reports/2026-12-18-analyst-model-benchmark.md |
| Canal `GPTM \| ALERTAS` | Recriado em 2026-12-18 (D-035), sem agente; aguarda conexão do número pelo painel | DECISION_LOG |
| Widget do site | Desvinculado do agente analista (D-032) | API_CATALOG |
| Amostras de webhooks | Não iniciado — depende de túnel + autorização | WEBHOOK_CATALOG |
| Cloudflare Tunnel | Não iniciado — `cloudflared` ausente | — |

## Fase 2 — progresso

| Incremento | Estado | Evidência |
|---|---|---|
| 2.1 Banco base, cadastro do sandbox, backup | Concluído (agendamento do backup pendente) | tests/reports/2026-12-18-core-db-base.md |
| 2.2 Credenciais n8n, cliente GPT Maker, tratamento de erros | Concluído — subworkflows CORE publicados no n8n local (autorizado em 2026-12-18) | tests/reports/2026-12-18-core-gptmaker-client.md |
| 2.3 Conversas e sincronização pela API | Concluído — `SINCRONIZACAO \| WORKSPACE` publicado e `SINCRONIZACAO \| API` ativo no n8n local (autorizado em 2026-12-19; leitura de hora em hora do sandbox) | tests/reports/2026-12-18-core-sync-api.md |
| 2.4 Ingestão e normalização de webhooks | Concluído com fixtures fictícias — `INGESTAO \| WEBHOOK` publicado e `INGESTAO \| NORMALIZACAO` ativo (autorizado); contrato real confirmado no 2.8 | tests/reports/2026-12-19-core-webhook-ingest.md |
| 2.5 Agente analista (fila, EXECUTOR, CHAMADA, prompts) | Concluído — cliente CORE com a conversa do analista publicado no n8n local (autorizado em 2026-12-19); analista real 5/5; EXECUTOR não ativado (sem tarefa de negócio até a Fase 3) | tests/reports/2026-12-19-core-analyst.md |
| 2.6a Ações externas (alerta, executor, decisões) | Concluído — testes sem HTTP; nada publicado nem ativado; a escrita por ação no cliente CORE ainda não está publicada | tests/reports/2026-12-21-core-actions.md |
| 2.6b Google Sheets (saída e aprovações) + alerta real | Concluído — alerta real recebido em 2026-12-29 e planilha testada com o Google real em 2026-12-30 (9/9). `APROVACAO \| LEITURA` e `CREDITOS \| RELATORIO` **ativos desde 2026-12-30** (autorizado) e `ERROS \| TRATAMENTO` republicado; 1ª leitura agendada sem falha (15:54 UTC). Acesso ao Google renovado sozinho após 1 hora (16:39 UTC), sem falha | tests/reports/2026-12-29-core-alert-real.md; tests/reports/2026-12-29-core-sheets.md |
| 2.7 Retenção de dados; importação dos 90 dias | Concluído — `MANUTENCAO \| RETENCAO` **ativo desde 2026-12-22** (autorizado), de hora em hora no minuto 17; contatos sem atividade há 12 meses anonimizados (D-061) e telefone no `chat_id` trocado por código (D-064); importação coberta pela 1ª sincronização (D-048), teste com token real pendente | tests/reports/2026-12-21-core-retention.md |
| 2.8 Amostras reais de webhooks | Concluído — 52 amostras reais dos 6 eventos, contrato confirmado; correções da D-065 publicadas e confirmadas com eventos reais; captura desfeita e túnel parado (D-063). `INGESTAO \| WEBHOOK` e `NORMALIZACAO` seguem ativos, sem agente configurado. Limites: um canal, sem documento nem vídeo, menos de 5 amostras em 5 eventos | tests/reports/2026-12-22-webhook-real-samples.md |

## Automações
| Automação | Estado | Evidência |
|---|---|---|
| 14 — Consumo de créditos | **Em testes** — coleta, anomalia, projeção e relatório prontos e testados com dados reais do sandbox. `CREDITOS \| COLETA` **ativa desde 2026-12-22** (autorizado), diária às 08h00; **não disparou de 23 a 29/12: o Docker parou em 2026-12-23** (coleta manual em 29/12). Correção da leitura após parada longa republicada em 2026-12-29 (autorizado) e confirmada com dados reais. Disparo agendado conferido em 2026-12-30, 08h00: saldo gravado e 2 alertas de anomalia enviados (ações 21 e 22, uma tentativa cada). `RELATORIO` **ativo desde 2026-12-30** (autorizado), todo dia às 08h30. Falta: 2 semanas em modo sombra (até 2027-01-13) e aprovação do usuário | tests/reports/2026-12-22-a14-credits.md |
| 15 — Identidade única do cliente | **Em testes** — vínculo por telefone ou e-mail idêntico, dúvidas e reversão pela planilha; testado no banco local e no n8n com Google falso. **Ativa desde 2026-12-30** (autorizado), a cada 15 minutos; 1ª execução agendada sem falha (16:47 UTC). Falta: aba no Google real (surge com o primeiro par), casos reais do workspace do piloto (~50 rotulados) e 2 semanas em modo sombra | tests/reports/2026-12-30-vendedor-identity.md |
| 1 — Radar de intenção de compra | **Em desenvolvimento** — nota, etapa, sinais, alerta e aba "Oportunidades" prontos e testados com dados e produtos fictícios. Analista real (autorizado, 2026-12-30): com as instruções v2, 20 de 22 conversas fictícias, etapa e nota certas em todas. **Não ativado.** Falta: lista real de produtos, ~50 casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-30-vendedor-radar.md |
| 16 — CRM que se atualiza sozinho | **Em desenvolvimento** — registro comercial por oportunidade, histórico, sugestões e aba "CRM" prontos e testados com dados fictícios. Analista real (autorizado, 2026-12-30): 13 de 14 conversas fictícias e 64 de 66 critérios com as instruções v1. Depende do radar (1). **Não ativado.** Falta: adaptador do HubSpot (espera a conta), casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-30-vendedor-crm.md |
| 2 — Recuperador inteligente de oportunidades | **Em desenvolvimento** — escolha, rascunho, aba "Recuperação", pedido de não contato e conferência antes do envio prontos e testados com dados fictícios, sem nenhum envio. Analista real (autorizado, 2026-12-30): 15 de 15 conversas fictícias com as instruções v1. Depende do radar (1). **Não ativado.** Falta: republicar o `ACAO \| EXECUTOR`, primeiro `send-message` real, casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-30-vendedor-recuperador.md |
| 4 — Detector de problemas não resolvidos | **Em desenvolvimento** — sinais, casos, alerta de caso grave, aba "Não resolvidos" e resumo semanal prontos e testados com dados fictícios, sem nenhum envio. Analista real (autorizado, 2026-12-30): 20 de 20 atendimentos fictícios, dois deles longos, com a conversa enviada em partes (D-077). Não depende do radar. **Não ativado.** Falta: um agente de atendimento real (workspace do piloto), ~50 casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-30-atendente-nao-resolvidos.md |
| 18 — Detector de gargalos operacionais | **Em desenvolvimento** — indicadores por dia, limite de 4 semanas, alerta e aba "Gargalos" prontos e testados com dados fictícios, sem nenhum envio; pedidos de pessoa de uma conversa real de 22/12 conferidos em banco descartável. Sem IA e sem crédito. **Não ativado.** Falta: republicar `SINCRONIZACAO \| WORKSPACE`, um agente de atendimento real com 4 semanas de histórico e 2 semanas em modo sombra | tests/reports/2026-12-31-estrategico-gargalos.md |
| 7 — Voice of Customer | **Em desenvolvimento** — menções com evidência, sugestão e aprovação de assuntos, relatório semanal com tendência e recorrência e aba de falas prontos e testados com dados fictícios. Sem alerta. Analista real (autorizado, 2026-12-31): 15 de 16 conversas fictícias e 32 de 33 critérios com as instruções v1. **Não ativado.** Falta: lista inicial de categorias a partir de conversas reais, ~50 casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-31-estrategico-voc.md |
| 21 — Alerta antecipado de churn | **Em desenvolvimento** — risco por pessoa com pontos fixos, alerta de risco alto ao responsável e aba "Retenção de clientes" prontos e testados com dados fictícios, sem nenhum envio. Analista real (autorizado, 2026-12-31): 19 de 20 conversas fictícias e 49 de 50 critérios com as instruções v1. Não depende do radar; usa os casos da 4 e as reclamações da 7. **Não ativado.** Falta: confirmação dos pontos (D-080), workspace do piloto, ~50 casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-31-estrategico-churn.md |
| 8 — Inteligência de origem e conversão | **Em desenvolvimento** — relatório por mês de chegada, com origem informada, anúncio, canal, agente, comportamento e resultado marcado por pessoa, pronto e testado com dados fictícios. Sem IA, crédito ou alerta. **Não ativado.** Falta: confirmação das regras (D-081), webhook `onNewMessage` no agente do piloto, um contato real vindo de anúncio (o formato de `referral` é hipótese), o radar (1) para os resultados e 2 semanas em modo sombra | tests/reports/2026-12-31-estrategico-origem.md |
| 24 — Auditor e consultor automático de agentes | **Em desenvolvimento** — verificação semanal de cada agente (só leitura), regras fixas, análise de textos pela IA e abas "Auditoria de agentes" e "Agentes verificados" prontas e testadas com dados fictícios. Nada é alterado no agente. Analista real (autorizado, 2027-01-01): 15 de 16 agentes fictícios e 26 de 27 critérios com as instruções v1. **Não ativado.** Falta: confirmação das regras (D-082), workspace do piloto, ~50 casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2026-12-31-treinador-auditor.md |
| 9 — Fábrica automática de conhecimento | **Em desenvolvimento** — registro das perguntas sem resposta, agrupamento, causa, rascunho com fontes públicas, aba "Perguntas sem resposta" e pedido na aba "Aprovações" prontos e testados com dados fictícios. Nenhum treinamento real criado. Analista real (autorizado, 2027-01-01): 14 de 18 casos fictícios e 42 de 48 critérios com as instruções v1; a v2 do rascunho está escrita e ainda não foi medida. **Não ativado.** Falta: medir a v2, confirmação das regras (D-083), republicar `GPTMAKER \| CLIENTE` e `APROVACAO \| LEITURA`, webhook `onLackKnowLedge` no agente do piloto, primeiro `POST` de treinamento real, ~50 casos rotulados pelo usuário e 2 semanas em modo sombra | tests/reports/2027-01-01-treinador-conhecimento.md |

A outra (10): **Não iniciado**.

## Pendências do usuário
- Fornecer depois o token do workspace real (piloto).
- Informar plataformas de anúncio: só para uma integração futura da automação 8, que não depende disso para funcionar.
- Domínio para o túnel (se houver); conta HubSpot gratuita (fase Vendedor).

## Achados que merecem atenção
- **2026-12-30 — limite de tamanho do analista (resolvido):** o GPT Maker corta cada texto em 4.196 caracteres, sem aviso, e a IA não via o fim das conversas. Agora a conversa vai em partes (D-077). `GPTMAKER | CLIENTE` republicado com autorização às 00:26 UTC de 31/12 e teste real da automação 4 repetido: 20 de 20, nenhum corte. Os resultados do radar, do CRM e do recuperador foram medidos com conversas curtas; as longas ainda não foram medidas nessas três.
- **2026-12-31:** o Docker Desktop não inicia com o Windows. O computador ficou desligado de 01h04 a 08h23 e nada rodou até o Docker ser aberto às 08h29; `n8n` e `postgres` voltaram sozinhos em cerca de 10 s (D-069). A coleta de créditos das 08h00 não disparou; a do dia seguinte relê os dias que faltam.
- **2027-01-01:** oito workflows ativos no n8n estão numa versão anterior à do repositório: `GPTMAKER | CLIENTE` (passa a aceitar a criação de treinamento aprovada; a automação 9 depende disso), `APROVACAO | LEITURA` (passa a mostrar o treinamento pedido e a contar a decisão para a automação 9), `SINCRONIZACAO | WORKSPACE` (passa a guardar o tipo das notificações e o nome de quem atende; as automações 4 e 18 dependem disso), `ACAO | EXECUTOR` (passa a conferir a conversa antes de enviar), `MANUTENCAO | RETENCAO` (passa a apagar também os dados do Vendedor, os casos da automação 4, os nomes de atendentes, as falas da automação 7 e as perguntas da automação 9) e, sem mudança de comportamento, `CREDITOS | COLETA`, `CREDITOS | RELATORIO` e `IDENTIDADE | VINCULO`. Republicar exige autorização; o `EXECUTOR` vem antes de ativar o recuperador.
- **2026-12-29:** sincronização, retenção e coleta ficaram paradas de 23 a 29/12 porque o Docker parou. `n8n` e `postgres` agora voltam junto com o Docker (D-069; branch local `chore/gptm-restart-policy` da stack, não enviada). Falta o usuário ligar o início automático do Docker Desktop.
- **2026-12-30:** a restauração do analista de 29/12 ficou incompleta. Uma ação de inatividade criada em 28/12 (fora deste projeto) manda uma mensagem 2 minutos depois de cada análise e dobra o custo. Não aparece nas configurações comparadas em 29/12. Retirada no mesmo dia, com autorização, e conferida por `GET`: nenhuma ação, encerramento em 5 minutos mantido, agente, configurações e webhooks sem mudança. Custo de 1 crédito por análise confirmado no mesmo dia, em 14 análises. Origem das mudanças ainda desconhecida.
- **2026-12-29:** o agente analista foi alterado fora deste projeto. Desfeito em 2026-12-29 com autorização: modelo de volta a `GPT_6_LUNA`, lembrete desligado, widget do site sem agente e texto de comportamento de 22/12 (tinha ganhado uma frase sobre lembrete a cada 10 segundos). Consumo no agente desde 23/12: 224 créditos (23/12), 154 (28/12) e uma bateria com cerca de 40 modelos em 29/12. O usuário informou que as mudanças não foram de propósito; origem desconhecida.
- O `POSTGRES_USER` do `.env` da stack não corresponde ao superusuário real do cluster (volume criado com outro usuário); a credencial `Postgres account` do n8n do usuário pode estar com o usuário antigo.
- O histórico do repositório `n8n-waha-local` (privado) contém as senhas antigas de Redis/Postgres em texto (commit `5d7021d`). Recomenda-se trocá-las.
- O workflow `Agente de IA de Agendamento` está **ativo** no n8n e ligado ao WAHA (sessão hoje desconectada).
- Os dois workflows `AI SDR whatsapp` (inativos) usam AI Agent v1.6; o n8n 3.0 removeu o AI Agent v1 — revisar antes de reativá-los.
- Backups de 2026-12-17 em `..\n8n-waha-local-backups\` contêm segredos (chave de criptografia do n8n).

## Próximo passo
Medir as instruções v2 do rascunho (automação 9) com o analista real, com autorização; depois, a automação 10 (laboratório de testes), a última da Fase 7. Para ativar a 4, a 7, a 8, a 9, a 18, a 21 e a 24: token do workspace do piloto e republicar os oito workflows; a 4, a 7, a 9, a 21 e a 24 precisam também do `ANALISTA | EXECUTOR` ligado, e a 9, do webhook `onLackKnowLedge` no agente. A ativação do CRM (16) e do recuperador (2) vem depois da do radar.

Automação 1 (radar), com autorização: com a lista de produtos e o workspace do piloto, ativar `ANALISTA \| EXECUTOR` e `RADAR DE INTENCAO \| ANALISE` e republicar os quatro workflows que mudaram no repositório (`MANUTENCAO \| RETENCAO`, `APROVACAO \| LEITURA`, `CREDITOS \| RELATORIO`, `IDENTIDADE \| VINCULO`). O radar precisa de um agente `analyzed` e da lista real de produtos para ter efeito. 1º relatório agendado (2026-12-31, 08h30): sem falha registrada e acesso ao Google renovado às 08h30min34s, quando só ele usa a planilha; a linha na aba "Créditos" ainda não foi conferida. Confirmar os limites das D-067 e D-072.

2.6b, quando o usuário concluir a configuração: credencial Google Sheets no n8n (a planilha o agente cria com ela). Aguardando autorização: ativar o executor do analista. Pendência do usuário: criar a tarefa agendada do backup (comando no RUNBOOK). A verificar na primeira automação com gatilho real: Error Workflow do workflow chamador (no CLI falha por limitação do n8n 3.6.6).
