# Benchmark de modelos para o agente analista — 2026-12-17/18

**Tipo de teste:** integração real (escrita autorizada) com dados **fictícios**. Grill R5-Q2: avaliar modelos de vários provedores.
**Objetivo:** escolher o modelo do agente analista, usando as automações 1, 4 e 16 como amostra das tarefas de classificação e extração.

## Método
- Agente: `GPTM | ANALISTA | POC` (o antigo Carlito, autorizado pelo usuário; backup local fora do git), sem treinamentos, sem transferência, sem divisão de mensagens.
- Chamada: `POST /v2/agent/{id}/conversation`, `contextId` novo por chamada (`gptm-analyst-` + 20 hex), tarefa + conversa no `prompt`, resposta exigida em JSON.
- Pontuação automática (`benchmark.py`): JSON válido, campos conferidos contra o rótulo de referência, evidência literal presente na conversa, `confidence` entre 0 e 1.
- Rodada 1: 12 casos simples (`cases.json`), 15 modelos. Rodada 2: 14 casos com armadilhas (`cases-hard.json`), 8 modelos que empataram.
- Uma execução por caso; falhas de infraestrutura repetidas com novo `contextId` (vale a última execução).
- Custo: saldo do workspace conferido antes de cada modelo; o cobrado coincidiu com `billing.md` em todos os modelos que responderam.

## Rodada 1 — casos simples (12)
| Modelo | Acerto geral | Intenção (1) | Não resolvido (4) | CRM (16) | JSON válido | JSON estrito | Evidência literal | Latência mediana | Latência máx. | Falhas / novas tentativas | Créditos/resposta (doc) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| DEEPSEEK_CHAT | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 2.4 s | 2.8 s | 0 / 0 | 1 |
| GPT_5_6_LUNA | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 3.1 s | 5.4 s | 0 / 0 | 1 |
| DEEPSEEK_V4_FLASH | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 4.0 s | 4.5 s | 0 / 0 | 1 |
| GPT_6_LUNA | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 4.0 s | 4.5 s | 0 / 0 | 1 |
| CLAUDE_5_5_HAIKU | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 6.0 s | 10.7 s | 0 / 0 | 1 |
| GPT_6_1_SOL | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 5.9 s | 6.5 s | 0 / 0 | 5 |
| CLAUDE_5_5_SONNET | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 6.0 s | 9.5 s | 0 / 0 | 5 |
| DEEPSEEK_V4_PRO | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 7.2 s | 12.9 s | 0 / 0 | 5 |
| GPT_5_6_TERRA | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 3.5 s | 5.9 s | 0 / 0 | 7 |
| GPT_4_1_MINI | 98% | 96% | 100% | 100% | 100% | 100% | 100% | 2.9 s | 3.2 s | 0 / 0 | 1 |
| DEEPINFRA_LLAMA3_3 | 95% | 96% | 94% | 95% | 100% | 100% | 100% | 7.6 s | 13.0 s | 0 / 0 | 1 |
| GPT_5_4_MINI | 87% | 92% | 81% | 85% | 100% | 100% | 33% | 2.9 s | 3.8 s | 0 / 0 | 2 |
| GPT_5_MINI | 0% | 0% | 0% | 0% | 0% | 0% | 100% | 2.7 s | 2.8 s | 0 / 24 | 1 |
| SABIA_3_1 | 0% | 0% | 0% | 0% | 0% | 0% | 100% | 1.4 s | 1.9 s | 0 / 24 | 3 |
| QWEN_2_5_MAX | 0% | 0% | 0% | 0% | 0% | 0% | 100% | 4.3 s | 5.3 s | 0 / 24 | 3 |

GPT-5 Mini, Sabiá 3.1 e Qwen 2.5 Max devolveram `message` vazio em todas as chamadas (sem cobrança): indisponíveis pela API.

## Rodada 2 — casos com armadilhas (14)
| Modelo | Acerto geral | Intenção (1) | Não resolvido (4) | CRM (16) | JSON válido | JSON estrito | Evidência literal | Latência mediana | Latência máx. | Falhas / novas tentativas | Créditos/resposta (doc) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GPT_6_LUNA | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 4.4 s | 5.5 s | 0 / 0 | 1 |
| CLAUDE_5_5_HAIKU | 98% | 97% | 100% | 100% | 100% | 100% | 100% | 5.5 s | 10.2 s | 0 / 0 | 1 |
| DEEPSEEK_V4_FLASH | 97% | 94% | 100% | 100% | 100% | 100% | 100% | 3.5 s | 6.0 s | 0 / 0 | 1 |
| GPT_6_1_SOL | 97% | 97% | 100% | 92% | 100% | 100% | 100% | 6.1 s | 6.9 s | 0 / 0 | 5 |
| DEEPSEEK_CHAT | 95% | 97% | 95% | 92% | 100% | 100% | 93% | 2.4 s | 2.6 s | 0 / 0 | 1 |
| GPT_5_6_LUNA | 95% | 94% | 100% | 92% | 100% | 100% | 100% | 3.8 s | 4.4 s | 0 / 0 | 1 |
| GPT_4_1_MINI | 95% | 94% | 100% | 92% | 100% | 100% | 100% | 3.8 s | 4.8 s | 0 / 0 | 1 |
| DEEPINFRA_LLAMA3_3 | 89% | 88% | 100% | 77% | 100% | 100% | 93% | 5.2 s | 6.8 s | 0 / 0 | 1 |

Claude 5.5 Sonnet não rodou na rodada 2 (saldo insuficiente: 57 créditos para ~80 necessários).

### Onde os modelos erraram
| Caso | Armadilha | Erros |
|---|---|---|
| h-crm-01 | Plano citado pelo **agente** não é interesse do cliente | 3 modelos puseram "plano Business" como produto; 2 deixaram nulo (rótulo discutível: o cliente pediu "qualificar leads") |
| h-intent-02 | "não tenho como pagar isso agora" | 6 modelos registraram a frase como `budget` (rótulo esperava nulo: é objeção, não valor — **rótulo discutível**) |
| h-intent-06 | Pediu proposta condicionada a integração | 3 modelos marcaram `pronto` (exagero) |
| h-intent-01 | Preço dito pelo agente | GPT-4.1 Mini usou o preço do agente como orçamento |
| h-intent-05 | Cliente ativo pedindo suporte | DeepSeek V3 deu score alto de compra |

## Resultado
| Posição | Modelo | Rodada 1 | Rodada 2 | Créditos/resposta | Latência mediana (R2) |
|---|---|---|---|---|---|
| 1 | **GPT-6 Luna** (`GPT_6_LUNA`) | 100% | 100% | 1 | 4,4 s |
| 2 | Claude 5.5 Haiku (`CLAUDE_5_5_HAIKU`) | 100% | 98% | 1 | 5,5 s |
| 3 | DeepSeek V4 Flash (`DEEPSEEK_V4_FLASH`) | 100% | 97% | 1 | 3,5 s |
| ref. | GPT-6.1 Sol (`GPT_6_1_SOL`) | 100% | 97% | 5 | 6,1 s |

**Recomendação:** `GPT_6_LUNA` como modelo padrão dos analistas; `CLAUDE_5_5_HAIKU` como alternativa de outro provedor (troca só de configuração). Modelos de 5 ou mais créditos não trouxeram ganho nestas tarefas.

## Limitações
- 26 casos fictícios rotulados pelo agente, uma execução por caso: não mede variância nem desempenho em conversas reais.
- Dois rótulos da rodada 2 são discutíveis (ver tabela de erros); sem eles a ordem dos três primeiros não muda.
- A instrução deve deixar explícito que `budget` é **valor** dito pelo cliente e que produto ou preço citados pelo agente não contam.
- O critério de produção continua: ≥80% de concordância com ~50 casos **reais** rotulados pelo usuário por automação.

## Arquivos
`tests/poc/analyst-benchmark/`: `benchmark.py`, `analyze.py`, `cases.json`, `cases-hard.json`, `results.jsonl`, `results-hard.jsonl`.
