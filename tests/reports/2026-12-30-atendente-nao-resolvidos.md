# Automação 4 — Detector de problemas não resolvidos

Data: 2026-12-30. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google falso. Dados fictícios. **Nada ativado, nenhuma mensagem enviada, nenhuma chamada ao Google nem ao GPT Maker.** O teste com o analista real está na última seção.

| Critério | Teste | Resultado |
|---|---|---|
| Atendimento encerrado só é analisado depois que a sincronização leu a conversa até o fim | banco | Passou |
| Atendimentos da mesma conversa: um por vez, do mais antigo para o mais novo, inclusive com nova tentativa ou falha | banco | Passou |
| Última mensagem do cliente sem resposta; "obrigado" por último não conta | unitário, banco | Passou |
| "Obrigado" sem solução vira caso | unitário (regra); IA real pendente | Passou na regra |
| Encerrado com algo pendente, de qualquer dos lados | unitário, n8n | Passou |
| Transferência sem resposta humana; resposta dada antes do horário de transferência registrado conta como resposta | unitário, banco | Passou |
| Volta em até 7 dias com o mesmo assunto, inclusive por outro canal da mesma pessoa; mais de 7 dias ou outra pessoa não conta | unitário, banco, n8n | Passou |
| Insatisfação só vale na voz do cliente | unitário | Passou |
| Resolvido nunca vira caso; sem trecho que comprove, só a transferência sem resposta abre | unitário, banco | Passou |
| Um caso por atendimento, também com quatro execuções ao mesmo tempo | banco | Passou |
| Alerta só para grave, aberto e recente, uma vez, sem o telefone inteiro | unitário, n8n | Passou |
| Status pela planilha com Responsável, com histórico; linha adulterada não vale | unitário, banco, n8n | Passou |
| Repetir a execução não muda nada | banco, n8n | Passou |
| Clientes diferentes não se misturam; cliente sem alerta nem planilha grava o caso e registra a falha | banco, n8n | Passou |
| Resumo da última semana completa, sem repetir a linha | unitário, banco, n8n | Passou |
| Retenção apaga assunto, justificativa e trechos depois de 12 meses e mantém o resto | banco | Passou |
| Migração desfeita e refeita | banco | Passou |

- Unitários: 212/212 no total (9 desta automação). Banco: `test_unresolved.py` 11/11. n8n: `gptmTestNaoRes01` 10/10 (execução 6623).
- Regressão no n8n: `gptmTestAcoes001` 8/8 (6386), `gptmTestPlanil01` 8/8 (6397), `gptmTestAnalis01` 10/10 (6695), `gptmTestRetenc01` 7/7 (6438), `gptmTestIdent01` 10/10 (6443), `gptmTestRadar001` 10/10 (6477), `gptmTestCrm00001` 10/10 (6529), `gptmTestRecup001` 10/10 (6576), `gptmTestCredit01` 8/8 (6667).
- Regressão no banco: `test_analysis.py` 9/9, `test_retention.py` 8/8, `test_core_base.py` 14/14, `test_crm.py` 13/13, `test_recovery.py` 19/19, `test_radar.py` 16/16, `test_sheets.py` 7/7.
- Alterações propositais: 47 (29 na lógica e 18 nas consultas), todas detectadas no fim. Duas só passaram a ser depois de reforçar os testes; numa delas quem barra é a restrição do banco.
- Volume: 30 mil atendimentos em 5 mil conversas; cada consulta leva de 0,02 a 0,23 s.

## O que os testes acharam
- A primeira versão da consulta que reúne os fatos levava 14 s com 30 mil atendimentos. Reescrita: 0,05 a 0,1 s.
- Num atendimento real do sandbox, a pessoa respondeu 148 s antes do `transferAt`. Comparar com esse horário acusaria falta de resposta sem ser verdade.
- As 27 mensagens de pessoas da empresa guardadas no sandbox vieram todas da API, nenhuma por webhook: por isso a análise espera a sincronização.
- `gptmTestAnalis01` falhou na regressão porque o cenário não simulava a sincronização, que agora é exigida; cenário corrigido.

## Analista real (autorizado, 2026-12-30)
`gptmTestNaoRea01`, execução 6880: 18 atendimentos fictícios, 18 chamadas, 18 créditos (1.709 → 1.691), nenhuma resposta inválida, maior tempo 5,5 s. Nada gravado no banco nem enviado.

- Resultado bruto: 17 de 18 atendimentos e 32 de 33 critérios.
- **O GPT Maker cortou 6 dos 18 pedidos em 4.196 caracteres** (`GET` nas conversas sintéticas). Num deles só se perdeu a data da última mensagem. Nos outros 5 a IA não viu o final: `transferido-e-resolvido` (a única falha: não viu "Pronto, alterado"), `voltou-com-o-mesmo-problema`, `voltou-com-outro-assunto`, `reclamou-mas-resolveu` e `reclama-de-terceiro`. Os quatro últimos deram certo sem a conversa inteira e não contam como prova.
- Nos 13 atendimentos que chegaram com o conteúdo inteiro: 13 certos, inclusive "obrigado" sem solução, ameaça de cancelar, situação grave definida pelo cliente, instrução escondida, venda que esfriou e pedido retirado.
- Testes anteriores do mesmo dia (radar, CRM e recuperador): maior pedido com 3.600 caracteres, nenhum cortado. Os resultados continuam valendo, mas só para conversas curtas.
- Corrigido com o envio em partes (`2026-12-30-analista-partes.md`). O teste foi repetido, abaixo.

### Repetição com a conversa inteira (autorizada, 2026-12-31 UTC)
`gptmTestNaoRea01`, execução 7144, depois de republicar o `GPTMAKER | CLIENTE`: 20 atendimentos fictícios (os 18 e dois longos), 20 chamadas, 20 créditos (1.687 → 1.667), nenhuma resposta inválida, maior tempo 7,0 s. Nada gravado no banco nem enviado.

- **20 de 20 atendimentos e 36 de 36 critérios.** Nenhum texto cortado (`GET` nas conversas sintéticas: o maior com 3.978 caracteres).
- Os 5 que antes chegaram sem o final agora citam o desfecho, com confiança de 0,96 a 1 (antes, de 0,5 a 0,93).
- Variação entre as duas rodadas: "obrigado" sem solução passou de média para grave (agente parado, o que geraria alerta), e a insatisfação apareceu num caso e sumiu em outro. Nenhuma mudou a abertura do caso.
- Rótulos do agente: bom sinal, não aprovação para produção.

## Limites
- Os rótulos dos 18 atendimentos fictícios do teste real são do agente, não do usuário.
- As abas "Não resolvidos" e "Resumo de não resolvidos" ainda não foram criadas no Google real.
- O sandbox não tem agente de atendimento: nenhum caso real foi analisado.
