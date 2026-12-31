# Automação 21 — Alerta antecipado de churn

Data: 2026-12-31. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google falso. **Nada ativado, nenhuma chamada ao Google, nenhum envio.** Dados fictícios. O teste com o analista real está numa seção própria.

| Critério | Teste | Resultado |
|---|---|---|
| Baixo, médio e alto pela soma fixa dos sinais; pontos trocados por cliente, 0 desliga | unitário | Passou |
| Pedir para cancelar é alto sozinho; só cobrança, só irritação ou um caso pendente não abre caso | unitário, n8n | Passou |
| Sinal da IA sem trecho do cliente, com fala da empresa como prova ou com confiança abaixo de 0,6 não conta | unitário | Passou |
| Quem ainda não é cliente, ou já saiu, não entra | unitário | Passou |
| Piora de humor só de um dia para outro | unitário, banco | Passou |
| Reclamações repetidas: dias diferentes, sem assunto recusado | banco | Passou |
| Casos da automação 4: só os pendentes; em tratamento continua contando | banco | Passou |
| Queda de contato: só de quem tinha rotina; não conta problema de uma semana, feriado, outro canal nem mensagem da empresa | banco | Passou |
| Contato sem histórico suficiente não gera sinal | banco | Passou |
| Desistiu de sair: a análise mais nova vale no lugar da anterior | banco | Passou |
| Um caso por pessoa, também com duas conversas ligadas pela identidade; execuções ao mesmo tempo | banco | Passou |
| O risco sobe com sinal novo e nunca desce sozinho | banco, n8n | Passou |
| Decisão de uma pessoa: os sinais de antes não reabrem; um novo abre outro caso | unitário, banco, n8n | Passou |
| Vence em 30 dias (médio) ou 90 (qualquer um) sem sinal novo, com histórico | banco | Passou |
| Alerta só do risco alto e recente, uma vez, em modo sombra, sem telefone completo | unitário, n8n | Passou |
| Nada é pedido para o cliente: nenhuma ação além do alerta ao responsável | n8n | Passou |
| Status sem responsável, desconhecido ou marcado enquanto o risco mudava: não aplica e avisa na linha | unitário | Passou |
| Clientes não se misturam; sem alerta configurado, abre o caso e registra a falha | banco, n8n | Passou |
| Tempo de espera próprio da tarefa (60 minutos) sem mudar o das outras; a IA lê só os últimos 30 dias | banco | Passou |
| Troca do identificador do chat e expurgo de 12 meses | banco | Passou |
| Migração desfeita e refeita, sem perder os casos da automação 4 | banco | Passou |

- Unitários: 255/255 no total (10 desta automação). Banco: `test_churn.py` 17/17. n8n: `gptmTestChurn001` 9/9 (execuções 9750 e 10217).
- Regressão no banco: as outras 15 suítes sem falha (172 testes).
- Regressão no n8n: `gptmTestPlanil01` 8/8 (9838), `gptmTestAnalis01` 10/10 (9870), `gptmTestRetenc01` 7/7 (9883), `gptmTestIdent01` 10/10 (9888), `gptmTestRadar001` 10/10 (9922), `gptmTestCrm00001` 10/10 (9973), `gptmTestRecup001` 10/10 (10021), `gptmTestNaoRes01` 10/10 (10073), `gptmTestCredit01` 8/8 (10117), `gptmTestVoc00001` 10/10 (10138), `gptmTestGarga001` 8/8 (10198).
- `gptmTestAcoes001`: 8/8 nas execuções 10255 e 10286; 6/8 em duas outras. Na 9827 o teste cruzou a virada do minuto e tudo indica que o `ACAO | EXECUTOR` ativo, que roda a cada minuto, tratou as ações fictícias antes do teste. Na 10267 o banco interno do n8n travou (`SQLITE_BUSY`), com outros contêineres da máquina em uso. Nenhuma ação real existia no período, e o cliente fictício não tem credencial. Rodar esse teste logo depois da virada do minuto.
- Alterações propositais: 78 (52 na lógica e 26 nas consultas). Todas detectadas no fim, 7 delas só depois de reforçar os testes.
- Volume: 4.000 conversas, 160 mil mensagens e 1.000 casos abertos.
- Os 12 workflows ativos não mudaram.

## O que a revisão e os testes acharam
- A consulta que junta os sinais levava 4 s com 4.000 clientes com sinal ao mesmo tempo, porque relia as análises de cada um. Reescrita: de 0,9 a 1,4 s, e 3,1 s com a máquina carregada por outros projetos. Roda a cada 15 minutos.
- Três conferências (duas no código e uma na consulta) não tinham efeito, porque outra já cobria o caso. Retiradas.

## Analista real (autorizado, 2026-12-31)
`gptmTestChuRea01`, execução 10369, instruções v1: 20 conversas fictícias, 20 análises e 2 partes guardadas, 20 créditos (1.651 → 1.631), nenhuma resposta inválida, maior tempo 7,5 s. Nada gravado no banco nem enviado; os 12 workflows ativos não mudaram.

- **19 de 20 conversas e 49 de 50 critérios.** Nenhum texto cortado (`GET` nas 20 conversas sintéticas: o maior com 3.729 caracteres).
- Certas, entre outras: brincadeira, hipótese de quem ainda não contratou, cancelar uma reunião, cancelar o serviço de outra empresa, desistência de sair, cobrança já resolvida, piora de humor entre dias diferentes, instrução escondida, motivo sem nome nem e-mail e a conversa longa, com o aviso no começo.
- **O erro:** em "o relatório não abre, que raiva desse sistema", a IA respondeu que não dá para saber se a pessoa já é cliente. Não muda o risco: a regra só exclui quem com certeza não é cliente ou já saiu.
- **Risco que a regra de pontos daria a essas respostas** (calculado depois, sem nova chamada): alto nos três pedidos de cancelamento e na conversa longa (pensa em sair + concorrente), médio na ameaça com prazo e na proposta de concorrente, nenhum caso nas outras 14.
- Instruções mantidas na v1. Rótulos do agente: bom sinal, não aprovação para produção.

## Não testado
- A mesma conversa analisada mais de uma vez (variação entre rodadas).
- Dados de um cliente real: os pontos e os limites foram escolhidos pelo agente e precisam dos casos rotulados pelo usuário.
- A aba na planilha real do Google e o alerta real.

## Limites conhecidos
- O mesmo cliente pode gerar um alerta da automação 4 (atendimento) e outro da 21 (risco de sair).
- Se o cliente desistir de sair depois de o caso ter sido aberto, o caso continua na fila até uma pessoa decidir ou o prazo vencer.
- Um caso de risco alto continua mostrando os sinais que o tornaram alto: um sinal novo mais fraco não aparece na linha.
- Sem a 4 e a 7 ligadas, os sinais que vêm delas não existem.
