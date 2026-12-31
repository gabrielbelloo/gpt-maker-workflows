# Automação 7 — Voz do cliente

Data: 2026-12-31. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google falso. **Nada ativado, nenhuma chamada ao Google.** Dados fictícios. O teste com o analista real está numa seção própria, no fim.

| Critério | Teste | Resultado |
|---|---|---|
| Mensagem com duas categorias vira duas menções | unitário, banco, n8n | Passou |
| Categoria nova só é sugestão: não aparece pelo nome no relatório antes de aprovada | unitário, banco, n8n | Passou |
| Item sem evidência, com fala da empresa como prova ou com confiança abaixo de 0,6 é descartado | unitário, banco | Passou |
| Cada menção aponta para a conversa e a mensagem do cliente | banco, n8n | Passou |
| Fala usada como contexto numa análise posterior não conta de novo | banco | Passou |
| Uma análise por conversa e por dia, sem adiar a cada mensagem; nada novo, nada a gastar | banco | Passou |
| Histórico: prazo próprio da tarefa, sem mudar o das outras | banco | Passou |
| Fora: tráfego sintético e agentes que não são `analyzed` | banco | Passou |
| Aprovar, renomear, juntar, recusar e voltar atrás pela planilha; sem corrente nem círculo de juntadas | unitário, banco, n8n | Passou |
| Decisão sem responsável, nome repetido ou destino não aprovado: não aplica e avisa na linha | unitário, banco, n8n | Passou |
| Contagem por pessoa: a mesma pessoa em duas conversas conta uma vez | banco | Passou |
| Semana de segunda 00h a domingo 23h59 (Brasília); conversa ainda não analisada não entra na conta | banco | Passou |
| Tendência por proporção, não por quantidade; problema recorrente só com 3 semanas e 3 clientes | unitário, banco | Passou |
| Repetir a classificação ou o relatório não muda nada | n8n | Passou |
| Aba semanal só com contagens; nas falas, só o final do telefone | unitário, n8n | Passou |
| Clientes não se misturam; cliente sem planilha guarda as falas e não falha | banco, n8n | Passou |
| Retenção apaga resumo e trecho depois de 12 meses e mantém a contagem | banco | Passou |
| Migração desfeita e refeita | banco | Passou |

- Unitários: 245/245 no total (15 desta automação). Banco: `test_voc.py` 15/15. n8n: `gptmTestVoc00001` 10/10 (execuções 8647 e 9099).
- Regressão no banco: as outras 14 suítes sem falha. Em `test_bottlenecks.py`, 1 falha na 1ª rodada: o teste desfazia "a última migração", que passou a ser a 0016. Teste corrigido, 10/10.
- Regressão no n8n: `gptmTestAcoes001` 8/8 (8795), `gptmTestPlanil01` 8/8 (8806), `gptmTestAnalis01` 10/10 (8837), `gptmTestRetenc01` 7/7 (8849), `gptmTestIdent01` 10/10 (8854), `gptmTestRadar001` 10/10 (8888), `gptmTestCrm00001` 10/10 (8939), `gptmTestRecup001` 10/10 (8987), `gptmTestNaoRes01` 10/10 (9034), `gptmTestCredit01` 8/8 (9078), `gptmTestGarga001` 8/8 (9164).
- Alterações propositais: 62 (44 na lógica e 18 nas consultas). 61 detectadas no fim, 7 delas só depois de reforçar os testes. A outra não muda o resultado: retira um filtro de estado que a mesma consulta aplica de novo.
- Volume: 160 mil mensagens, 24 mil falas e 300 categorias: todas as consultas abaixo de 1 segundo.

## O que a revisão e os testes acharam
- A aba semanal levava exemplos do que os clientes disseram. Como essas linhas ficam na planilha sem prazo, a retenção de 12 meses não valeria para elas. Retirado: ficou só na aba de falas, que guarda 28 dias.
- Aprovar várias categorias na mesma rodada podia passar do limite de 80. Corrigido.
- A consulta que monta o pedido à IA levava 4,4 s por conversa com 24 mil falas e 300 categorias, porque recontava as falas de cada uma. Agora leva 0,23 s.

## Analista real (autorizado, 2026-12-31)
`gptmTestVocRea01`, execução 9437, instruções v1: 16 conversas fictícias, 16 análises e 2 partes guardadas, 16 créditos (1.667 → 1.651), nenhuma resposta inválida, maior tempo 5,4 s. Nada gravado no banco nem enviado; os 12 workflows ativos não mudaram.

- **15 de 16 conversas e 32 de 33 critérios.** Nenhum texto cortado (`GET` nas 16 conversas sintéticas: o maior com 3.712 caracteres).
- Certas, entre outras: dois assuntos na mesma mensagem, reaproveitar assunto aprovado e sugerido, reclamação repetida contada uma vez, ironia, reclamação sobre outra empresa, conversa em que só a empresa citou o problema, instrução escondida, resumo sem nome nem e-mail e a conversa longa, com um assunto no começo e outro no fim.
- **O erro:** "meu número desconectou de novo, como faço pra conectar?" virou dificuldade e também necessidade, no mesmo assunto. As instruções dizem que "não sabe como usar" é dificuldade e que "pergunta por informação" é necessidade: a frase cabe nas duas. Efeito: o cliente conta uma vez no total do assunto, e a tendência e o problema recorrente não mudam; a coluna "Necessidades" soma um a mais e a fala aparece em duas linhas.
- Instruções mantidas na v1. Perguntas do tipo "como faço para…" são comuns em atendimento: conferir nas conversas reais e, se repetir, esclarecer a regra numa v2 e medir de novo.
- Observado, sem contar como erro: "por telefone ninguém atende" entrou no assunto aprovado "Tempo de resposta do suporte". A IA tende a encaixar no assunto que já existe.
- Rótulos do agente: bom sinal, não aprovação para produção.

## Não testado
- A mesma conversa analisada mais de uma vez (variação entre rodadas) e uma lista longa de assuntos aprovados com a IA real.
- Dados de um cliente real e a lista inicial de categorias que sai deles.
- As três abas na planilha real do Google.
