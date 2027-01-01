# Plano de implementação

Status: **aprovado pelo usuário em 2026-12-18**; Fase 2 em desenvolvimento.
A ordem segue o Grill (automação 14 logo após a infraestrutura). Cada incremento termina com testes, evidências, commit e merge, e com `PROJECT_STATUS.md`/`CHANGELOG.md` atualizados.

| Fase | Conteúdo | Estado |
|---|---|---|
| 1 | Investigação e planejamento | **Concluída e aprovada (2026-12-18)** ([PHASE1_REPORT.md](PHASE1_REPORT.md)) |
| 2 | Infraestrutura compartilhada (CORE) | **Em desenvolvimento** — 2.1 a 2.4 concluídos (pendente: agendamento do backup pelo usuário; subworkflows CORE publicados no n8n local) |
| 3 | Automação 14 — Créditos | Planejado |
| 4 | Vendedor — 15, 1, 16, 2 | Planejado |
| 5 | Atendente — 4 | **Em desenvolvimento** desde 2026-12-30 |
| 6 | Estratégico — 18, 7, 21, 8 | **Em desenvolvimento** desde 2026-12-31 |
| 7 | Treinador — 24, 9, 10 | **Em desenvolvimento** desde 2026-12-31 |
| 8 | Integração e homologação | Planejado |
| 9 | Preparação para produção | Planejado |

Ordem interna ajustada por dependência técnica, sem mudar módulos nem responsabilidades: 15 antes de 1 (identidade é base das oportunidades); 18 e 7 antes de 21 (21 lê 4 e 7); 24 antes de 9 e 10 (mesma leitura de agentes, sem efeito externo).

## Fase 2 — CORE

| Inc. | Entrega | Depende de | Testes de saída |
|---|---|---|---|
| 2.1 ✅ | Migrações base: `tenants`, `tenant_configs`, `agents`, `channels`, `processing_failures`, `sync_watermarks`; cadastro do sandbox; backup diário do `gptm_intel` | — | Migração aplica e reverte; restauração do backup testada |
| 2.2 ✅ | Credenciais n8n (GPT Maker do sandbox, Postgres `gptm_intel`); `CORE \| GPTMAKER \| CLIENTE`; `CORE \| ERROS \| TRATAMENTO` | 2.1 | Os três envelopes, paginação até página vazia, 4xx sem retry, 5xx/timeout com backoff (mock), erro registrado sem dados pessoais |
| 2.3 ✅ | Migrações de conversa; `CORE \| SINCRONIZACAO \| API` com marca d'água; cadastro de agentes e canais | 2.2 | Sincroniza os ~479 atendimentos do sandbox; segunda execução não duplica; tráfego sintético marcado |
| 2.4 ✅ | `CORE \| INGESTAO \| WEBHOOK` + `NORMALIZACAO` com fixtures | 2.3 | Segredo inválido rejeitado; agente de outro cliente rejeitado; duplicata e fora de ordem; reprocessamento |
| 2.5 ✅ | `analysis_jobs`, `analyst_runs`, `CORE \| ANALISTA \| EXECUTOR` e `CHAMADA`; prompts versionados | 2.3 | Espera de ociosidade; concorrência (dois executores, um job); `success:false`, mensagem vazia, JSON inválido, evidência inexistente |
| 2.6a ✅ | `external_actions`; `CORE \| SAIDA \| ALERTA` (modo sombra, deduplicação, limite por hora), `ACAO \| EXECUTOR` (escritas no GPT Maker só por ação aprovada, uma vez, D-047/D-056); decisões no banco (`action-decide.sql`) | 2.2 | Ação aprovada executada uma vez mesmo com execuções sobrepostas; alerta deduplicado; incerta nunca repetida |
| 2.6b | `CORE \| SAIDA \| SHEETS`, `APROVACAO \| LEITURA`; teste real de alerta em modo sombra | 2.6a + credencial Google + planilha + canal `GPTM \| ALERTAS` conectado + telefone de sombra | Aprovação lida da planilha executada uma vez mesmo com leitura repetida; linha adulterada recusada; alerta real recebido uma vez |
| 2.7 ✅ | `CORE \| MANUTENCAO \| RETENCAO`; importação dos 90 dias (quando houver token real; já coberta pela 1ª sincronização, D-048) | 2.3 | Retenção apaga só o que passou de 12 meses; importação retomável |
| 2.8 ✅ | Amostras reais de webhooks: túnel + configuração dos webhooks **(exige autorização)**; contrato no WEBHOOK_CATALOG | 2.4 + autorização | Payloads reais validados contra as fixtures |

Sem token real, 2.1–2.6 avançam no sandbox; 2.7 (importação) e a homologação dependem do token.

## Fase 3 — Automação 14
Coleta diária, anomalia (> 2× mediana de 14 dias), projeção de esgotamento, relatório semanal, alerta. Testável com dados reais do sandbox. Critério de produção: sem rotulagem (exceção do Grill).

## Fase 4 — Vendedor
1. **15** — normalização E.164/e-mail, vínculo exato, fila de revisão, reversão.
2. **1** — tarefa `intent`, oportunidades, nota de corte por cliente, alerta.
3. **16** — tarefa `crm_extract`, regras de sobrescrita, histórico, adaptador `canonical_only`; adaptador `hubspot` quando houver conta.
4. **2** — seleção diária, rascunho, aprovação, `send-message` idempotente, limites de tentativa, opt-out.

## Fase 5 — Atendente
**4** — sinais determinísticos + tarefa `unresolved`, casos, planilha com status, alerta de graves, resumo semanal.

## Fase 6 — Estratégico
**18** ✅ construída em 2026-12-31, não ativada (indicadores, p90, D-078) → **7** ✅ construída em 2026-12-31, não ativada (uma análise por conversa e dia, categorias por sugestão e aprovação, D-079; analista real 15/16; a lista inicial de categorias sai das conversas reais) → **21** ✅ construída em 2026-12-31, não ativada (pontos fixos por sinal, fila de retenção, D-080; analista real 19/20) → **8** ✅ construída em 2026-12-31, não ativada (relatório por mês de chegada, sem tabela nova, D-081). Fase 6 construída.

## Fase 7 — Treinador
**24** ✅ construída em 2026-12-31, não ativada (verificação semanal, regras fixas + tarefa `agent_audit`, D-082; analista real 15/16) → **9** ✅ construída em 2027-01-01, não ativada (registro, agrupamento, rascunho com fontes, aprovação, criação de treinamento, D-083; analista real 14/18 com a v1 e 16/16 rascunhos com a v2) → **10** (perguntas de referência, execução `gptm-lab-*`, regressões; só em agentes autorizados após revisão das intenções).

## Fase 8 — Integração e homologação
Por automação: ~50 casos reais propostos pelo agente e rotulados pelo usuário (≥80% de concordância, exceto 14) e 2 semanas em modo sombra. Testes integrados das leituras entre automações (2←1, 21←4/7, 8←1, 10←9).

## Fase 9 — Preparação para produção
Hospedagem 24×7, backups e restauração, runbook final, plano de implantação, ativação só com autorização expressa por workflow.

## Autorizações previstas (a pedir no momento de cada ação)
- Configurar webhooks em agentes (2.8 e piloto).
- Criar credencial Google e planilhas na conta do usuário (2.6).
- Envios reais de alerta fora do modo sombra; `send-message` (2); criação de treinamento (9); execuções do laboratório em agente real (10); gravação no HubSpot (16).
