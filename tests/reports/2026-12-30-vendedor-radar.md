# Automação 1 — radar de intenção de compra

Data: 2026-12-30. Tipo: mock (lógica), integração local (banco descartável), n8n local com Google falso e integração real com o analista (última seção). Dados e produtos fictícios. **Nada ativado, nenhum alerta enviado, nenhuma chamada ao Google.**

| Critério | Teste | Resultado |
|---|---|---|
| Nota exatamente no corte é quente; corte e produtos vêm da configuração | unitário, banco | Passou |
| Preço ou produto dito só pela empresa não vira sinal | unitário | Passou |
| Sem evidência não há oportunidade; sinal sem trecho literal é descartado | unitário | Passou |
| Um alerta por oportunidade e etapa; etapa nova avisa de novo | unitário, banco, n8n | Passou |
| Alerta em modo sombra, com o final do telefone e não o número | unitário, n8n | Passou |
| Oportunidade morna fica só no banco; suporte não abre oportunidade | banco, n8n | Passou |
| Só uma pessoa marca ganha ou perdida; dá para reabrir | unitário, banco, n8n | Passou |
| Depois do fechamento, só mensagens novas contam; interesse novo abre outra oportunidade | banco, n8n | Passou |
| Análise repetida, atrasada ou lida por quatro execuções ao mesmo tempo | banco, n8n | Passou |
| Clientes diferentes não se misturam | banco, n8n | Passou |
| Retenção apaga valor e trecho dos sinais; a troca do ID do chat chega à oportunidade | banco | Passou |
| Cliente sem alerta configurado: grava, registra a falha e não marca como avisado | n8n | Passou |

- Unitários: 174/174 no total. Banco: `test_radar.py` 16/16. n8n `gptmTestRadar001`: 10/10 (execuções 4420 e 4535, esta depois da última mudança).
- Regressão: `gptmTestIdent01` 10/10 (4587), `gptmTestPlanil01` 8/8 (4622), `gptmTestCredit01` 8/8 (4654), `gptmTestRetenc01` 7/7 (4676), `gptmTestAnalis01` 10/10 (4513); as outras 9 suítes de banco passaram.
- Depois dos testes: nenhum cliente fictício, oportunidade ou ação no banco; nenhuma falha registrada.
- Alterações propositais na lógica: 21, das quais 20 detectadas. A que passou mostrou uma proteção sem efeito, removida.
- Volume: 20 mil oportunidades abertas; a consulta devolve as 500 mais recentes.

Problemas corrigidos nos testes: preparação do cenário do n8n (linha de ação incompleta) e status de cliente inexistente num teste de banco. Nenhum era do radar.

**Ainda não verificado**
- Aba "Oportunidades" no Google real.
- Os ~50 casos rotulados pelo usuário e as 2 semanas em modo sombra (critério de produção).

## Analista real (`GPT_6_LUNA`), com autorização do usuário

Integração real, 18 conversas fictícias com rótulos do agente; execução 4733 de `gptmTestRadRea1`, instruções `intent` v1. Nada foi gravado no banco. Custo: 36 créditos (18 das análises e 18 da ação de inatividade descrita abaixo; o saldo lido logo depois, 1.800, ainda não tinha a segunda parte).

| Medida | Resultado |
|---|---|
| Conversas com tudo certo | 16 de 18 |
| Critérios certos | 66 de 69 |
| Respostas inválidas ou evidência inexistente | 0 em 18 chamadas |
| Etapa e nota dentro do esperado | 18 de 18 |
| Maior tempo de resposta | 6,4 s |

As conversas com armadilha passaram: preço dito só pela empresa, ironia, interesse de 90 dias atrás, compra já concluída, desistência, suporte e instrução escondida na mensagem.

As três falhas são sinais que faltaram: pedir desconto e depender da diretoria não viraram objeção; pedir orçamento não virou pedido de fechamento. Nenhuma muda nota, etapa ou alerta; só deixam a linha e o texto do alerta menos completos.

**Versão 2 das instruções:** diz que a mesma frase pode render mais de um sinal e detalha objeção e fechamento. O teste ganhou 4 conversas novas (22 no total), escritas depois da v1, uma delas para conferir se a v2 não vê objeção onde não há.

### Versão 2 (execução 5207, com autorização)

| Medida | v1 (18 conversas) | v2 nas mesmas 18 | v2 nas 4 novas |
|---|---|---|---|
| Conversas com tudo certo | 16 | 17 | 3 |
| Etapa e nota dentro do esperado | 18 | 18 | 4 |
| Respostas inválidas | 0 | 0 | 0 |

- No total, 20 de 22 conversas e 91 de 93 critérios.
- Falhas que restam: "aprovar com a diretoria na segunda" vira só prazo, não objeção; "sem pressa" vira sinal de urgência, com o valor "Sem pressa".
- `orcamento-confirmado` ("isso, cabe sim") foi de 60 (avaliando) para 82 (pronto): passa a gerar alerta. O rótulo aceita os dois; é um caso a conferir com os rótulos do usuário.
- Cada versão rodou uma vez: a diferença é pequena e pode variar. A v2 fica como a versão a usar. Não ajustei mais, para não moldar as instruções aos meus próprios rótulos; o próximo ajuste parte dos ~50 casos do usuário.

### Custo dobrado por uma ação de inatividade
O analista gastou 2 créditos por análise, não 1: cerca de 2 minutos depois de cada resposta, ele manda uma segunda mensagem ("Já se passaram 2 minutos desde sua última mensagem…"). Causa, confirmada por `GET /v2/agent/{agentId}/idle-actions`: ação de inatividade criada em 2026-12-28 às 13h21, fora deste projeto. Os chats de 18 e 21/12 não têm a segunda mensagem. As análises não são afetadas, porque o workflow usa só a primeira resposta. Ação retirada depois dos testes, com autorização; o custo de 1 crédito ainda não foi conferido numa análise nova. Custo da v2 até a última leitura: 44 créditos (saldo 1.738).
