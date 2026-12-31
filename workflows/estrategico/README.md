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

## Automação 7 — voz do cliente (D-079)

### GPTM | ESTRATEGICO | VOC | CLASSIFICACAO (`gptmEstVocCla01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | A cada 15 minutos e "Entrada de teste" (`only_workspace`) |
| Fonte | Análises `voc` prontas da fila do analista: uma por conversa e por dia em que o cliente escreveu (`conversation_daily`), com ou sem atendimento encerrado |
| Menções | Tipo, assunto, resumo de até 200 caracteres e a mensagem do cliente que comprova. Confiança mínima 0,6; sem evidência, descarta. Fala já contada numa análise anterior não conta de novo |
| Categorias | Assunto que não existe entra como sugestão. Aba "Categorias": sugeridas por pelo menos 2 clientes (`rules.voc.min_people`), aprovadas, e recusadas ou juntadas nos últimos 30 dias. Decisões `APROVAR`, `JUNTAR` e `RECUSAR`, com Responsável. No máximo 80 aprovadas: é o que vai no pedido à IA |
| Falhas | Gravação, leitura ou decisão que falha vai para `processing_failures`, sem parar os outros clientes. Decisão não aplicada fica na planilha com o motivo em "Aviso" |
| Dados pessoais | Assunto, resumo e trecho mascarados (telefone e e-mail). A retenção apaga resumo e trecho depois de 12 meses |

### GPTM | ESTRATEGICO | VOC | RELATORIO (`gptmEstVocRel01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | Todo dia às 09h00 e 15h00 (Brasília) e "Entrada de teste". Refaz as 4 últimas semanas fechadas com as categorias de agora; repetir não muda nada |
| Aba "Voz do cliente" | Uma linha por semana com o total e uma por categoria aprovada: clientes diferentes, proporção, reclamações, dificuldades, necessidades, elogios, tendência e problema recorrente. Só contagens. "Menções fora das categorias aprovadas" mostra o que ainda espera decisão |
| Tendência | Proporção da semana contra a das 4 anteriores juntas: 1,5× ou mais é "Subindo", 0,5× ou menos é "Caindo", sempre com pelo menos 3 clientes de diferença. Menos de 20 clientes antes: "Sem histórico" |
| Problema recorrente | Reclamação ou dificuldade em pelo menos 3 das últimas 4 semanas, com 3 clientes ou mais |
| Aba "Falas de clientes" | As falas dos últimos 28 dias (até 500), com cliente, assunto, trecho e agente. A linha sai da aba depois disso |

### Testes da automação 7
- `GPTM | ESTRATEGICO | TESTES | VOC` (`gptmTestVoc00001`): cenário fictício com o Google falso.
- `GPTM | ESTRATEGICO | TESTES | VOC REAL` (`gptmTestVocRea01`): 16 conversas fictícias no analista real. Gasta créditos: exige autorização. Não grava no banco.
- `tests/workflows/voc.test.mjs` e `tests/db/test_voc.py`.

## Automação 21 — alerta antecipado de churn (D-080)

### GPTM | ESTRATEGICO | CHURN | AVALIACAO (`gptmEstChuAva01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | A cada 15 minutos e "Entrada de teste" (`only_workspace`). Repetir não muda nada |
| Fonte | Análises `churn` prontas da fila do analista (uma por conversa, 60 minutos depois da última mensagem do cliente, sobre os últimos 30 dias), casos pendentes da automação 4, reclamações da 7 e os dias em que o cliente escreveu |
| Risco | Soma fixa de pontos por pessoa (`CHURN_SIGNALS` em `src/churn.js`; `rules.churn.points` do cliente pode trocar): 3 é alto, 2 é médio, 1 não abre caso. Só sinais dos últimos 30 dias e depois da última decisão. Quem não é cliente, ou já saiu, não entra |
| Queda de contato | `sql/churn-people.sql`: até 1/4 dos dias em que a pessoa costumava escrever, só com rotina de 8 dias em 3 das 4 quinzenas anteriores. Se todos os clientes caíram pela metade, não conta |
| Caso | Um ativo por pessoa, com motivo, justificativa, sinais e até 5 trechos. O risco sobe sozinho e nunca desce. Médio sem sinal novo vence em 30 dias; qualquer um, em 90 |
| Alerta | Só risco alto, uma vez por caso, chave `a21:churn` + caso, com sinal de até 72 horas (queda de contato: sempre). Só grava em `external_actions`, para o responsável; quem envia é o `ACAO \| EXECUTOR` |
| Planilha | Aba "Retenção de clientes". Status `EM CONTATO`, `MANTIDO`, `PERDIDO`, `FALSO POSITIVO` e `ABERTO`, com Responsável |
| Efeito no cliente | Nenhum: não escreve mensagem nem rascunho. O contato é de uma pessoa |
| Falhas | Gravação, alerta, leitura ou decisão que falha vai para `processing_failures`, sem parar os outros clientes |
| Dados pessoais | Nome, final do telefone e trechos mascarados. A retenção apaga motivo, justificativa e trechos depois de 12 meses |

### Testes da automação 21
- `GPTM | ESTRATEGICO | TESTES | CHURN` (`gptmTestChurn001`): cenário fictício com o Google falso e alerta que nasce `suppressed`.
- `GPTM | ESTRATEGICO | TESTES | CHURN REAL` (`gptmTestChuRea01`): 20 conversas fictícias no analista real. Gasta créditos: exige autorização. Não grava no banco.
- `tests/workflows/churn.test.mjs` e `tests/db/test_churn.py`.

## Automação 8 — origem e conversão (D-081)

### GPTM | ESTRATEGICO | ORIGEM | RELATORIO (`gptmEstOriRel01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | Todo dia às 09h10 e 15h10 e "Entrada de teste" (`only_workspace`). Repetir não muda nada |
| Fonte | `sql/origin-months.sql`: contatos (pessoas) pelo mês em que a primeira conversa começou, o atual e os 3 anteriores |
| Origem | O que o GPT Maker informou nas primeiras 24 horas da primeira conversa: anúncio, outra indicação, sem anúncio ou desconhecida. Só existe no webhook `onNewMessage` |
| Anúncio | Identificado por ID, título ou endereço sem parâmetros. Até 40 por mês; o resto vai somado em "Outros" |
| Resultado | Ganho e perdido só da marcação de uma pessoa na aba "Oportunidades". "Provável ganho" é sugestão da IA (aberta, etapa "pronto para comprar"). Sem o radar, colunas vazias |
| Planilha | Aba "Origem dos contatos", uma linha por mês e recorte (total, origem, anúncio, canal, agente). Linha que deixou de valer sai; anotação de pessoa fica |
| Efeitos | Só a planilha. Sem IA, crédito, alerta ou mensagem |
| Falhas | Leitura ou gravação recusada vai para `processing_failures`, sem parar os outros clientes |
| Dados pessoais | Nenhum: só contagens; título e endereço do anúncio passam pelo mascaramento |

### Testes da automação 8
- `GPTM | ESTRATEGICO | TESTES | ORIGEM` (`gptmTestOrigem01`): cenário fictício com o Google falso.
- `tests/workflows/origins.test.mjs` e `tests/db/test_origins.py`.
