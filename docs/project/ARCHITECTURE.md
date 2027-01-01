# Arquitetura

Status: **proposta da Fase 1 (2026-12-18), aguardando aprovação**. Fatos que sustentam o desenho: [PHASE1_REPORT.md](PHASE1_REPORT.md) e [API_CATALOG.md](API_CATALOG.md).

## 1. Visão geral

```text
                 ┌──────────── GPT Maker (workspace do cliente) ────────────┐
                 │  webhooks por agente            API v2 (leitura)        │
                 └───────┬─────────────────────────────┬───────────────────┘
                         │ Cloudflare Tunnel           │ sincronização periódica
                         ▼                             ▼
   CORE | INGESTAO | WEBHOOK            CORE | SINCRONIZACAO | API (+ importação de 90 dias)
   (segredo, cliente, agente,                       │
    bruto + deduplicação, 200 rápido)               │
                         └──────────► PostgreSQL gptm_intel ◄──────────┘
                                        │  normalização (contatos, chats,
                                        │  mensagens, atendimentos, eventos)
                                        ▼
                         analysis_jobs (fila no Postgres, com espera de ociosidade)
                                        │
                     CORE | ANALISTA | EXECUTOR ──► agente analista (/conversation)
                                        │           (workspace do analista)
                                        ▼
                  Workflows das automações (regras determinísticas + saídas da IA)
                                        │
          ┌──────────────────┬──────────┴─────────┬─────────────────────────┐
          ▼                  ▼                    ▼                         ▼
   Google Sheets       Alertas WhatsApp     Adaptadores de CRM     Escritas no GPT Maker
   (filas, aprovação,  (`GPTM | ALERTAS`    (canônico; HubSpot     (send-message, treinamento)
    relatórios)         ou WAHA)             na homologação)        só após aprovação
```

## 2. Princípios aplicados

| Princípio | Como |
|---|---|
| API como fonte de verdade | Webhook é sinal rápido; a sincronização reconcilia chats e atendimentos e preenche lacunas (eventos perdidos, fora de ordem) |
| Recebimento separado da análise | Ingestão grava e responde; análise roda em fila própria |
| Determinístico antes de IA | Tempos, limites, regras de vínculo, anomalias e filtros são SQL/código; IA só interpreta texto |
| Idempotência | Chaves nativas (`messageId`, `interactionId`, `contactId`) e chaves únicas no banco; efeitos externos com `idempotency_key` |
| Multi-cliente | `workspace_id` em toda linha; configuração por cliente; cliente validado pelo segredo da URL e pelo cadastro de agentes |
| Sem infraestrutura extra | Fila no Postgres (`FOR UPDATE SKIP LOCKED`); Redis não é necessário no volume previsto (reavaliar com volume real) |
| Tráfego sintético fora das análises | Exclui chats `type = API` e `contextId` com prefixo `gptm-analyst-`/`gptm-lab-` |

## 3. Componentes CORE (Fase 2)

Nomes no padrão `GPTM | MODULO | AUTOMACAO | FUNCAO`.

| Workflow | Gatilho | Responsabilidade |
|---|---|---|
| `GPTM \| CORE \| INGESTAO \| WEBHOOK` | Webhook n8n `/webhook/5b1a0000-aaaa-4bbb-8ccc-000000000001/gptm/{segredo}/{evento}` | Resolve o cliente pelo segredo (hash em `tenants`), valida o agente no cadastro, grava `inbound_events` com chave de deduplicação, responde 200 (403/400/404 nas recusas). Implementado e testado com fixtures (2.4); não publicado |
| `GPTM \| CORE \| INGESTAO \| NORMALIZACAO` | Varredura a cada minuto (D-052) | Converte eventos brutos em `messages`, `interaction_events` e `interactions`, um evento por vez; marca processado, em espera ou falho. Agendar análises entra no 2.5. Implementado e testado (2.4); não ativado |
| `GPTM \| CORE \| SINCRONIZACAO \| API` | Agendado (a cada hora) | Chama `… \| WORKSPACE` para cada cliente ativo |
| `GPTM \| CORE \| SINCRONIZACAO \| WORKSPACE` | Subworkflow | Agentes e canais; atendimentos (janela de 72 h + abertos) e chats em ordem decrescente até a marca d'água; mensagens dos chats com atividade nova; gravação idempotente; marcas d'água só avançam sem erro (D-048) |
| `GPTM \| CORE \| GPTMAKER \| CLIENTE` | Subworkflow | Chamada HTTP com timeout, envelope `{data}`/lista/`{pages}`, paginação, backoff só em leitura, classificação de erro |
| `GPTM \| CORE \| ANALISTA \| EXECUTOR` ✅ (2.5) | A cada minuto | Agenda as tarefas configuradas (espera de ociosidade), pega jobs vencidos (`SKIP LOCKED`, lote 3), chama a CHAMADA, grava resultado e `analyst_runs` |
| `GPTM \| CORE \| ANALISTA \| CHAMADA` ✅ (2.5) | Subworkflow embutido no EXECUTOR | Monta prompt (tarefa versionada + transcrição JSON com IDs curtos), `contextId` `gptm-analyst-` + 20 hex, valida `success`, mensagem, JSON, schema, evidência literal; uma nova tentativa se inválido |
| `GPTM \| CORE \| SAIDA \| SHEETS` ✅ (2.6b) | Subworkflow embutido | Lê e grava as abas do cliente por coluna-chave: relê e envia só a diferença, num pedido atômico (D-070) |
| `GPTM \| CORE \| APROVACAO \| LEITURA` ✅ (2.6b) | A cada 5 min | Mantém a aba "Aprovações" igual ao banco; decisão só vale com a linha intacta → `action-decide.sql` (D-070) |
| `GPTM \| CORE \| ACAO \| EXECUTOR` ✅ | A cada minuto | Executa ações aprovadas uma vez pelo cliente CORE (só `action_id`); incerto → `uncertain`, nunca repete (D-056) |
| `GPTM \| CORE \| SAIDA \| ALERTA` ✅ | Subworkflow | Grava alertas como ações aprovadas pela política, deduplicadas e com limite por hora; em modo sombra só aos `shadow_recipients` (D-056). WAHA: alternativa futura |
| `GPTM \| CORE \| ERROS \| TRATAMENTO` | Error Workflow do n8n | Registra `processing_failures` (transitório × permanente), alerta falhas permanentes |
| `GPTM \| CORE \| MANUTENCAO \| RETENCAO` ✅ (2.7) | A cada hora (min. 17) | Apaga o conteúdo com mais de 12 meses (mensagens, observações, eventos brutos encerrados, saídas do analista, pedidos de ações encerradas) e as falhas antigas; anonimiza contatos sem atividade há 12 meses (D-061); as linhas e os agregados ficam; contagens em `maintenance_runs` (D-059) |

Workflows são versionados como JSON em `workflows/<modulo>/`, importados no n8n local por CLI (`n8n import:workflow`) e exportados de volta após edição. Credenciais nunca vão para o JSON.

## 4. Analista de IA

- Um agente analista genérico por workspace de análise, comportamento "responda só JSON" (validado no benchmark). As instruções de cada tarefa vão no prompt, versionadas no repositório (`prompts/<tarefa>/vN.md`) com o schema JSON correspondente.
- Modelo: `GPT_6_LUNA`; reserva `CLAUDE_5_5_HAIKU` (D-030), trocado por configuração.
- **Onde roda (D-039)**: no piloto, no sandbox, separado do workspace real. Para cada cliente-chave, a configuração `analysis_workspace_id`/`analyst_agent_id` é decidida na entrada do cliente (workspace do usuário ou do cliente).
- Gatilho por conversa (D-040): o evento agenda a análise, que roda após 15 min sem mensagem nova (configurável por cliente); o job é reprogramado a cada mensagem. Fim de atendimento dispara a análise da automação 4 sem espera.
- O schema da tarefa pode pedir campos das regras do cliente (`x-context`, ex.: produtos) e limitar a evidência a um papel (`x-evidence-role`, ex.: só o cliente). A transcrição leva o dia de cada mensagem (D-073). `crm_extract` recebe também o registro comercial atual e só é agendada com oportunidade aberta (D-074). `recovery_draft` é agendada pelo recuperador, não pelo `EXECUTOR`, e recebe também a data de hoje (D-075). `unresolved` recebe os atendimentos da mesma pessoa nos 7 dias anteriores (D-076). `voc` recebe as categorias aprovadas e as sugeridas, e só as mensagens novas da conversa, com 3 dias de contexto (D-079).
- Tarefas iniciais (uma chamada cada; a fusão de tarefas numa chamada só entra se um novo benchmark mantiver a qualidade): `intent` (1), `crm_extract` (16), `unresolved` (4), `voc` (7), `churn` (21), `recovery_draft` (2), `knowledge_cluster`/`knowledge_draft` (9), `lab_grade` (10), `agent_audit` (24).
- Saída sempre com `confidence` e `evidence` (ID e trecho literal da mensagem). Evidência que não aparece na transcrição invalida o item.
- Saída inválida: uma nova tentativa; persistindo, `analyst_runs` com falha e o job vai para `failed` sem efeito.

## 5. Desenho por automação

| Nº | Workflow(s) | Fluxo |
|---|---|---|
| 14 | `GPTM \| ESTRATEGICO \| CREDITOS \| COLETA`, `… \| RELATORIO` | Diário: saldo do workspace + consumo por agente/dia/modelo → `credit_balance_snapshots`/`daily_credit_usages`; anomalia = dia > 2× mediana de 14 dias → alerta; projeção = saldo ÷ média de 14 dias; relatório semanal |
| 15 | `GPTM \| VENDEDOR \| IDENTIDADE \| VINCULO` ✅ | A cada 15 min, contatos novos ou alterados: telefone E.164 e e-mail minúsculo; coincidência exata → vínculo automático; nome parecido → fila de revisão; vínculo reversível |
| 1 | `GPTM \| VENDEDOR \| RADAR DE INTENCAO \| ANALISE` ✅ | A cada 5 min, job `intent` concluído e ainda não aproveitado → oportunidade (nota, etapa, sinais com evidência) + histórico; cruzou a nota de corte → planilha + alerta (uma vez por oportunidade e etapa); GANHA ou PERDIDA marcada na planilha (D-073) |
| 16 | `GPTM \| VENDEDOR \| CRM AUTOMATICO \| EXTRACAO`, `… \| SINCRONIZACAO` | Oportunidade aberta pelo radar (1) → job `crm_extract` → campos com confiança; regra: humano nunca sobrescrito, ≥0,8 substitui, abaixo vira sugestão; histórico; adaptador envia ao CRM configurado |
| 2 | `GPTM \| VENDEDOR \| RECUPERADOR \| SELECAO` ✅ | Seleção a partir das 08h00 (até 10 por dia): nota ≥50, 3 dias sem mensagem do cliente nem da empresa, <2 tentativas, ≥7 dias da última, sem pedido de não contato → job `recovery_draft` → regras fixas sobre o rascunho → fila de aprovação. O envio é do `ACAO \| EXECUTOR`, que relê a conversa na API antes; cliente respondeu → cancelada; canal sem envio automático ou envio recusado → "abordagem manual" (D-075) |
| 4 | `GPTM \| ATENDENTE \| NAO RESOLVIDOS \| ANALISE` ✅ | Fim de atendimento, depois da sincronização → job `unresolved` → sinais (a)(c)(d) por regra; (b), assunto e gravidade por IA; (e) com os atendimentos da pessoa nos 7 dias anteriores → caso + aba "Não resolvidos"; grave → alerta (D-076) |
| 4 | `GPTM \| ATENDENTE \| NAO RESOLVIDOS \| RESUMO` ✅ | Todo dia às 08h40: linha da última semana completa na aba "Resumo de não resolvidos" |
| 7 | `GPTM \| ESTRATEGICO \| VOC \| CLASSIFICACAO` ✅ | Job `voc` (uma por conversa e dia) → menções com evidência → assunto aprovado, ou sugestão na aba "Categorias"; lê as decisões da aba a cada 15 minutos (D-079) |
| 7 | `GPTM \| ESTRATEGICO \| VOC \| RELATORIO` ✅ | Todo dia às 09h00 e 15h00: as 4 últimas semanas fechadas na aba "Voz do cliente" (clientes, proporção, tendência, recorrência) e as falas dos últimos 28 dias na aba "Falas de clientes" |
| 18 | `GPTM \| ESTRATEGICO \| GARGALOS \| INDICADORES` ✅ | Todo dia às 08h50 e 14h50: 1ª resposta, espera por pessoa, duração e transferências por dia, no total, por agente, atendente e hora → uma linha por dia na aba "Gargalos" e um alerta quando a mediana do dia passa do p90 de 4 semanas (D-078) |
| 21 | `GPTM \| ESTRATEGICO \| CHURN \| AVALIACAO` ✅ | A cada 15 minutos, por pessoa: job `churn` (uma por conversa, 60 minutos depois da última mensagem; quer sair, concorrente, cobrança, irritação) + casos da 4, reclamações da 7 e queda de contato → pontos fixos → médio ou alto com justificativa; alto → alerta e fila na aba "Retenção de clientes"; lê os status da aba (D-080) |
| 8 | `GPTM \| ESTRATEGICO \| ORIGEM \| RELATORIO` ✅ | Todo dia às 09h10 e 15h10: contatos novos por mês de chegada (o atual e os 3 anteriores), por origem informada no webhook, anúncio, canal e agente, com comportamento e resultado marcado por pessoa → aba "Origem dos contatos", só contagens. Sem IA e sem alerta (D-081) |
| 9 | `GPTM \| TREINADOR \| CONHECIMENTO \| FONTES` ✅, `… \| REGISTRO` ✅, `… \| SUGESTAO` ✅ | Semanal: páginas públicas cadastradas (só `GET`, sem credencial) → trechos no banco. `onLackKnowLedge` → pergunta registrada; textos do agente relidos. A cada 30 minutos: agrupamento (IA) → causa e rascunho com fontes (IA) → aba "Perguntas sem resposta" → pedido na aba "Aprovações" → `POST` treinamento pelo `ACAO \| EXECUTOR` (D-083) |
| 10 | `GPTM \| TREINADOR \| LABORATORIO \| EXECUCAO` | Semanal e após mudança de treinamento: perguntas de referência aprovadas → `/conversation` no agente com `gptm-lab-*` → critérios determinísticos + nota do analista → regressão comparada à execução anterior |
| 24 | `GPTM \| TREINADOR \| AUDITOR \| ANALISE` ✅, `… \| RECOMENDACOES` ✅ | Uma vez por semana e por agente: leitura (só `GET`) de configurações, comportamento, intenções e treinamentos → regras fixas; textos que mudaram → tarefa `agent_audit` (IA). A cada 30 minutos: recomendações priorizadas na aba "Auditoria de agentes", com status de uma pessoa; nunca aplica (D-082) |

## 6. Contrato canônico de CRM

Operações que todo adaptador implementa (entrada e saída no formato canônico, sem campos específicos de um CRM):

| Operação | Entrada | Saída |
|---|---|---|
| `upsert_contact` | pessoa canônica (nome, telefones, e-mails, `person_id`) | `remote_id` |
| `upsert_deal` | oportunidade (etapa, nota, valor, produto, `opportunity_id`) | `remote_id` |
| `set_fields` | campos comerciais alterados + origem | resultado por campo |
| `add_activity` | nota/compromisso com evidência | `remote_id` |

Adaptadores: `canonical_only` (padrão, só Postgres) e `hubspot` (homologação, gravação automática). CRM real de produção: gravação só com aprovação. Mapeamento por cliente fica na configuração; `crm_sync_states` guarda `remote_id` e hash do último envio para não repetir.

## 7. Segurança e isolamento

- Segredo longo e aleatório por cliente na URL do webhook, guardado como hash; evento com agente fora do cadastro do cliente é rejeitado e registrado.
- Token do GPT Maker por cliente nas credenciais do n8n, nunca no banco ou nos JSON versionados.
- Logs e evidências de teste mascaram telefone e e-mail.
- Retenção: texto de mensagens 12 meses; agregados sem dados pessoais sem prazo.

## 8. Pontos em aberto

- Formato real dos webhooks, deduplicação e ordem (amostras exigem túnel + autorização para configurar webhooks).
- Hospedagem de produção (antes da Fase 9).
- Necessidade de Redis (só se o volume real justificar).
