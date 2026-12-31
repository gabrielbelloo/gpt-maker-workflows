# Automação 8 — Inteligência de origem e conversão

Data: 2026-12-31. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google falso. **Nada ativado, nenhuma chamada ao Google nem ao GPT Maker.** Dados fictícios. A automação não usa IA nem gasta crédito.

| Critério | Teste | Resultado |
|---|---|---|
| Origem só do que foi informado: anúncio, outra indicação, sem anúncio; sem o dado, "Desconhecida" | banco, n8n | Passou |
| Só valem as primeiras 24 horas da primeira conversa, e só mensagem do cliente | banco | Passou |
| Ganho e perdido só da marcação de uma pessoa; "provável ganho" não conta como ganho | banco, n8n | Passou |
| Sem o radar, as colunas de resultado ficam vazias, não zero | unitário, banco | Passou |
| % de ganhos só a partir de 20 contatos | unitário, n8n | Passou |
| Contato conta uma vez, no mês da primeira conversa, também com conversas ligadas pela identidade | banco | Passou |
| Mês e dia de Brasília; contato antigo que volta não é novo | banco | Passou |
| Voltou em outro dia e atendido por pessoa; agente do primeiro atendimento | banco, n8n | Passou |
| Ficam fora: conversa sintética, tipos e prefixos excluídos do cliente, agente analista, quem nunca escreveu | banco | Passou |
| Clientes não se misturam; sem planilha ou pausado, não entra | banco, n8n | Passou |
| Contagens iguais às de um cálculo à parte (240 conversas sorteadas, dois clientes) | banco | Passou |
| Origem que chega depois tira a linha antiga; anotação de pessoa e meses antigos ficam | unitário, n8n | Passou |
| Anúncio por ID, título ou endereço sem parâmetros; telefone e e-mail mascarados | unitário, banco, n8n | Passou |
| Muitos anúncios: 40 por mês, o resto somado em "Outros", dentro do limite da planilha | unitário | Passou |
| Repetir não muda nada; nenhum nome, telefone ou fala na planilha | n8n | Passou |

- Unitários: 262/262 no total (7 desta automação). Banco: `test_origins.py` 11/11. n8n: `gptmTestOrigem01` 10/10 (execução 11018).
- Regressão no n8n: os outros 13 testes sem falha: `gptmTestAcoes001` 8/8 (10596), `gptmTestPlanil01` 8/8 (10607), `gptmTestAnalis01` 10/10 (10638), `gptmTestRetenc01` 7/7 (10650), `gptmTestIdent01` 10/10 (10654), `gptmTestRadar001` 10/10 (10689), `gptmTestCrm00001` 10/10 (10740), `gptmTestRecup001` 10/10 (10788), `gptmTestNaoRes01` 10/10 (10835), `gptmTestCredit01` 8/8 (10879), `gptmTestVoc00001` 10/10 (10900), `gptmTestGarga001` 8/8 (10960), `gptmTestChurn001` 9/9 (10979).
- Regressão no banco: as outras 16 suítes sem falha (189 testes).
- Alterações propositais: 80 (34 na lógica e 46 na consulta). Todas detectadas no fim, 6 delas só depois de reforçar os testes.
- Volume: 20.000 conversas e 400 mil mensagens, 1,5 s (1,7 s sem estatísticas do banco).
- Os 12 workflows ativos não mudaram.

## O que a revisão e os testes acharam
- A primeira versão da consulta passava de 60 s com 20.000 conversas quando o banco ainda não tinha estatísticas, como logo depois de importar um histórico. Reescrita para ler cada conversa uma vez.
- O cálculo do mês fazia conta com ano e mês, e nenhum teste rodado em dezembro pegaria um erro na virada do ano. Trocado por comparação direta de datas.

## Não testado
- Um contato real vindo de anúncio. Nas amostras reais, `fromAd` veio sempre falso e `referral`, sempre nulo: o conteúdo de `referral` é hipótese (nomes de campo do WhatsApp). Se vier diferente, o contato continua contado como anúncio ou indicação, sem o nome do anúncio.
- A aba na planilha real do Google.
- Dados de um cliente real: a janela de 24 horas e o mínimo de 20 contatos foram escolhidos pelo agente (D-081).

## Limites conhecidos
- A origem só existe do dia em que o webhook `onNewMessage` for ligado em diante. Mensagem que chega com o computador ou o túnel desligado entra depois pela API, sem origem: "Desconhecida".
- Ganho só pode ser marcado em quem apareceu na aba "Oportunidades" (nota de corte do radar). Venda de quem não chegou lá não é contada.
- Cada mês é refeito por mais 3 meses; venda marcada depois disso não altera a linha.
