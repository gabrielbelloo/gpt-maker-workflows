# Workflows ESTRATÉGICO

Gerados por `workflows/tools/build.py` a partir de `templates/`, `src/` e `sql/`. Ativos no n8n local (autorizados): `COLETA` desde 2026-12-22 e `RELATORIO` desde 2026-12-30. Reimportar despublica; publicar de novo exige autorização.

## Automação 14 — controle de consumo de créditos (D-067)

### GPTM | ESTRATEGICO | CREDITOS | COLETA (`gptmEstCredCol1`)

| Item | Descrição |
|---|---|
| Gatilho | Todo dia às 08h00 (Brasília) e "Entrada de teste" (`only_workspace` limita a um cliente) |
| Leituras | Cliente CORE, só `GET`: saldo do workspace e consumo por agente e mês. Primeira coleta de cada agente: `rules.history_import_days` (90); depois, desde 5 dias antes da última coleta. Agente 3 dias atrás do mais recente do cliente (apagado no GPT Maker) não é lido |
| Gravação | `credit_balance_snapshots` (uma linha por coleta) e `daily_credit_usages` (atualiza o mesmo dia/modelo). Se um mês de um agente falhar, nada desse agente é gravado: a próxima coleta relê o período |
| Anomalia | Consumo do dia > `anomaly_factor` (2) × mediana dos `median_window_days` (14) dias anteriores, no total e por agente. Só dias fechados; os 3 últimos são reavaliados a cada coleta |
| Contra alerta sem sentido | `min_daily_credits` (50) e `min_history_days` (7): padrões técnicos, configuráveis em `rules.credits` |
| Projeção | Saldo ÷ média diária dos 14 dias; só com saldo finito, lido há menos de 2 dias, e com o histórico mínimo |
| Saída | Um pedido por cliente e dia ao `SAIDA \| ALERTA` (embutido), chave `a14:anomalia` + dia: o mesmo alerta não sai duas vezes. Só grava em `external_actions`; quem envia é o `ACAO \| EXECUTOR` |
| Falhas | Leitura com erro, resposta fora do formato e alerta recusado vão para `processing_failures` |
| Dados pessoais | Nenhum |

### GPTM | ESTRATEGICO | CREDITOS | RELATORIO (`gptmEstCredRel1`)

| Item | Descrição |
|---|---|
| Gatilho | Todo dia às 08h30 (Brasília) e "Entrada de teste". A linha é da semana fechada: repetir só atualiza; se o computador estiver desligado na segunda, sai no dia seguinte |
| Relatório | Um item por cliente com a última semana fechada (segunda a domingo): total, variação sobre a semana anterior (nula se não houver dados dela), por dia, agente e modelo, anomalias, projeção e situação do plano |
| Efeitos | Uma linha por semana na aba "Créditos" (chave = segunda-feira), pelo `SAIDA \| SHEETS` embutido. Saldo, média, dias restantes e plano ficam como estavam quando a linha foi criada |
| Falhas | Gravação recusada vai para `processing_failures` |
| Estado | Ativo desde 2026-12-30 (autorizado); primeiro disparo agendado em 2026-12-31, 08h30 |

### Testes da automação 14
- `GPTM | ESTRATEGICO | TESTES | CREDITOS` (`gptmTestCredit01`): cenário fictício; a credencial do cliente de teste não existe, então nada sai para a API; a planilha usa o Google falso.
- `GPTM | ESTRATEGICO | TESTES | CREDITOS REAL` (`gptmTestCredRea1`): leitura real do sandbox; grava no banco local.
- `tests/workflows/credits.test.mjs` e `tests/db/test_credits.py`.

## Automação 18 — detector de gargalos operacionais (D-078)

### GPTM | ESTRATEGICO | GARGALOS | INDICADORES (`gptmEstGarInd01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | Todo dia às 08h50 e 14h50 (Brasília) e "Entrada de teste" (`only_workspace`). Repetir não muda nada; o segundo horário cobre o computador ligado mais tarde |
| Fonte | `messages` e `interactions` do banco. Sem chamada ao GPT Maker, sem IA, sem crédito. Depende de `messages.notification_type`, que só a versão nova da `SINCRONIZACAO \| WORKSPACE` grava |
| Quem entra | Atendimentos de agentes `analyzed`, fora do tráfego sintético. Só dias fechados que a sincronização já cobriu, os 7 últimos |
| Indicadores | 1ª resposta, espera por uma pessoa, duração e transferências; no total, por agente, por atendente (espera) e por hora (1ª resposta e espera). Definições em `sql/bottleneck-stats.sql` |
| Alerta | Um por cliente e dia, chave `a18:gargalo` + dia, com até 10 linhas. Mediana do dia acima do p90 dos 28 dias anteriores; os 3 últimos dias são reavaliados. Só grava em `external_actions`; quem envia é o `ACAO \| EXECUTOR` |
| Contra alerta sem sentido | 28 dias de dados, 5 valores no dia, 30 na referência e piso em minutos (`rules.bottlenecks.min_minutes`: `first_reply` 1, `human_wait` 5, `duration` 10) |
| Planilha | Aba "Gargalos", uma linha por dia com atendimento. Sem 4 semanas de dados, a linha sai sem a coluna "Normal até" |
| Falhas | Alerta ou gravação recusada vai para `processing_failures`, sem parar os outros clientes |
| Dados pessoais | Nome dos atendentes da empresa, na planilha e no alerta. Nada do cliente |

### Testes da automação 18
- `GPTM | ESTRATEGICO | TESTES | GARGALOS` (`gptmTestGarga001`): cenário fictício, Google falso, alerta que nasce `suppressed`.
- `tests/workflows/bottlenecks.test.mjs` e `tests/db/test_bottlenecks.py`.
