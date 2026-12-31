# Workflows ATENDENTE

Gerados por `workflows/tools/build.py` a partir de `templates/`, `src/` e `sql/`. O módulo tem só a automação 4. Nenhum workflow ativo.

## Automação 4 — Detector de problemas não resolvidos (D-076)

### GPTM | ATENDENTE | NAO RESOLVIDOS | ANALISE (`gptmAteNaoAna01`)

| Item | Descrição |
|---|---|
| Gatilho | A cada 5 minutos e "Entrada de teste" (`only_workspace` limita a um cliente) |
| Entrada | Análises prontas da tarefa `unresolved` (até 50 por rodada). O `ANALISTA \| EXECUTOR` analisa cada atendimento encerrado uma vez, depois que a sincronização leu a conversa até o fim |
| Por que esperar a sincronização | A resposta de uma pessoa da empresa só chega por ela (27 de 27 no sandbox). Antes disso, "ninguém respondeu" poderia ser falso. O alerta sai até cerca de 1 hora depois do fim do atendimento |
| Sinais | Regra fixa: última mensagem do cliente sem resposta, encerrado com algo pendente, transferido e nenhuma pessoa respondeu (o pedido vem da notificação `TRANSFER_*` da conversa, porque `transferAt` só existe quando alguém assume; assumir sem escrever não é responder). IA: insatisfação explícita (só na voz do cliente) e volta com o mesmo assunto em até 7 dias (o atendimento anterior é conferido no banco) |
| Quando vira caso | A IA diz que não foi resolvido, com trecho que comprove; ou diz que não havia pedido, mas há insatisfação, falta de resposta ou transferência sem resposta. "Resolvido" nunca vira caso |
| Gravidade | Leve, média ou grave, pela IA. `rules.unresolved.severe_when` lista situações que o cliente considera graves |
| Alerta | Só caso grave e ainda aberto, uma vez, se o atendimento terminou há menos de 24 horas. Em modo sombra, vai para o responsável do projeto |
| Planilha | Aba "Não resolvidos": abertos e em tratamento dos últimos 90 dias e decididos nos últimos 30. Uma pessoa marca `EM TRATAMENTO`, `RESOLVIDO`, `FALSO POSITIVO` ou `ABERTO`, com o Responsável |
| Efeitos | Banco local (`cases`, `case_changes`), aba "Não resolvidos" e pedidos de alerta. Nada é enviado a clientes |
| Idempotência | Um caso por atendimento; análise aproveitada e caso na mesma transação; alerta com chave `a4:caso` + ID |
| Falhas | Planilha ou alerta fora do ar: os casos são gravados mesmo assim. Tudo vai para `processing_failures`, no máximo uma vez por hora |
| Limites conhecidos | Atendimento em que o cliente só mandou áudio ou imagem sem texto não é analisado. Conversa reaberta como outro atendimento gera outro caso |
| Estado | **Não ativado** (exige autorização; ver RUNBOOK) |

### GPTM | ATENDENTE | NAO RESOLVIDOS | RESUMO (`gptmAteNaoRes01`)

Todo dia às 08h40, grava na aba "Resumo de não resolvidos" uma linha da última semana completa (segunda a domingo): atendimentos analisados, casos, gravidade, sinais, assuntos e situação, inclusive falsos positivos. A mesma linha é atualizada até a semana seguinte. Semana sem atendimento analisado não gera linha. **Não ativado.**

### Testes
- `GPTM | ATENDENTE | TESTES | NAO RESOLVIDOS` (`gptmTestNaoRes01`): dois clientes fictícios, Google falso, nenhum envio.
- `GPTM | ATENDENTE | TESTES | NAO RESOLVIDOS REAL` (`gptmTestNaoRea01`): **chama o analista real do sandbox** (18 atendimentos fictícios, 1 a 2 créditos cada, cria chats sintéticos; exige autorização). Não grava no banco nem envia.
- `tests/workflows/unresolved.test.mjs`; `tests/db/test_unresolved.py` (aceita nomes de testes).
