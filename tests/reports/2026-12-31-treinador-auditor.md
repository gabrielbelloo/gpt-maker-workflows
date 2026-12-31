# Automação 24 — Auditor e consultor automático de agentes

Data: 2026-12-31. Tipo: mock (lógica), integração local (banco descartável) e n8n local com a API e o Google falsos. **Nada ativado, nenhuma escrita no GPT Maker, nenhuma chamada ao analista real, nenhum crédito gasto.** Dados fictícios. Na investigação houve só leituras (`GET`) no sandbox.

| Critério | Teste | Resultado |
|---|---|---|
| Treinamento repetido, e com o mesmo texto e números diferentes | unitário, n8n | Passou |
| Intenção sem endereço, com endereço de teste, sem criptografia, sem dizer quando usar ou igual a outra | unitário, n8n | Passou |
| Transferência desligada com texto que manda transferir; "nunca transfira" não conta | unitário, n8n | Passou |
| Condição vencida: vale a última data da frase; data futura, de hoje ou sem ano não acusa | unitário | Passou |
| Contradição, conflito e repetição da IA só com trecho dos dois lados | unitário, n8n | Passou |
| Agente em ordem não gera recomendação | unitário | Passou |
| Só `GET` na API; nenhuma ação externa pedida | unitário, n8n | Passou |
| Chave no endereço, cabeçalho, parâmetro ou corpo de intenção nunca é guardada, enviada à IA ou mostrada | unitário, n8n | Passou |
| Leitura incompleta é falha e é tentada de novo; os outros agentes seguem | unitário, n8n | Passou |
| Agente apagado no GPT Maker não é falha, e as recomendações dele saem | unitário, banco, n8n | Passou |
| Uma verificação por semana (segunda, 00h00 de Brasília), também dos inativos; analista fora | banco, n8n | Passou |
| IA só quando o texto muda; análise que falhou espera a próxima verificação | banco | Passou |
| Análise sobre texto que já mudou é descartada | banco | Passou |
| Corrigido some; aplicado que continua lá volta; descartado não volta | banco, n8n | Passou |
| Mesmo achado com outras palavras fica na mesma linha | unitário | Passou |
| Status sem Responsável não vale; marcação antiga é limpa quando a recomendação volta | unitário, n8n | Passou |
| Fonte que a API não entrega: lacuna vira prioridade baixa, com aviso | unitário | Passou |
| Clientes não se misturam; gravações simultâneas não duplicam; repetir não muda nada | banco, n8n | Passou |
| Migração desfeita e refeita | banco | Passou |

- Unitários: 282/282 no total (20 desta automação). Banco: `test_auditor.py` 16/16. n8n: `gptmTestAudit001` 10/10 (execução 11699, na versão final).
- Regressão no n8n: os outros 14 testes sem falha: `gptmTestAcoes001` 8/8 (11251), `gptmTestPlanil01` 8/8 (11262), `gptmTestAnalis01` 10/10 (11293), `gptmTestRetenc01` 7/7 (11305), `gptmTestIdent01` 10/10 (11309), `gptmTestRadar001` 10/10 (11344), `gptmTestCrm00001` 10/10 (11395), `gptmTestRecup001` 10/10 (11443), `gptmTestNaoRes01` 10/10 (11489), `gptmTestCredit01` 8/8 (11533), `gptmTestVoc00001` 10/10 (11555), `gptmTestGarga001` 8/8 (11620), `gptmTestChurn001` 9/9 (11639), `gptmTestOrigem01` 10/10 (11674).
- Regressão no banco: as outras 17 suítes sem falha (200 testes). A `test_analysis.py` precisou de ajuste: ela compara a linha inteira do agendamento, que ganhou o contador de agentes.
- Alterações propositais: 81 (37 na lógica e 44 nas consultas). 80 detectadas no fim, 13 delas só depois de reforçar os testes. A que sobrou não muda o resultado: tirar a primeira barreira contra achado repetido na mesma leitura, porque a chave única do banco barra do mesmo jeito.
- Volume: 300 agentes com 100 textos e 20 recomendações cada, cada consulta em menos de 3 s.
- Regras fixas na cópia local de um agente real antigo (fora do git): nenhum alarme falso; com a transferência desligada, só essa recomendação.
- Os 12 workflows ativos não mudaram.

## O que a revisão e os testes acharam
- Um site como `localhostel.com` era acusado de endereço de teste. Corrigido antes do primeiro commit.
- Uma frase com duas datas ("de … até …") usava a primeira e acusava condição ainda válida. Agora vale a última.
- Se a API devolvesse os treinamentos em outra ordem, o agente pareceria mudado e gastaria um crédito. Agora a ordem é sempre a do ID.
- A IA repetiria a transferência desligada, que a regra fixa já aponta. Agora só uma das duas aparece.

## Não testado
- As instruções `agent_audit` v1 com a IA real: 16 agentes fictícios prontos em `GPTM | TREINADOR | TESTES | AUDITOR REAL`, com autorização. Custo de 16 a 32 créditos.
- Agente real com site, vídeo, documento ou intenção `WEBHOOK`: os formatos vêm da documentação, não de amostra.
- As duas abas na planilha real do Google.

## Limites conhecidos
- A API não entrega o conteúdo de sites, vídeos e documentos nem as regras de transferência: não são conferidos. A aba "Agentes verificados" diz o que ficou de fora de cada agente.
- As regras fixas olham padrões de texto: transferência ou validade escrita de outra forma pode passar. A IA cobre parte disso.
- Agente com mais de cerca de 44 mil caracteres: os treinamentos do começo da lista não vão para a IA (as regras fixas leem todos). A quantidade aparece na aba.
- Regra que junta vários textos numa recomendação só (transferência desligada, treinamento escrito como pergunta, vazio, site não relido): se for descartada, casos novos do mesmo tipo também não aparecem.
- Até 500 recomendações por cliente na planilha, as abertas e de prioridade alta primeiro.
