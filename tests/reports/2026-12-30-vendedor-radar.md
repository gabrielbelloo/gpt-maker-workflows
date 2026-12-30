# Automação 1 — radar de intenção de compra

Data: 2026-12-30. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google falso. Dados e produtos fictícios. **Nada ativado, nenhum alerta enviado, nenhuma chamada ao Google nem ao GPT Maker.**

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
- Analista real: `gptmTestRadRea1` está pronto, com 18 conversas fictícias rotuladas pelo agente (cerca de 1 crédito cada). Depende de autorização.
- Aba "Oportunidades" no Google real.
- Os ~50 casos rotulados pelo usuário e as 2 semanas em modo sombra (critério de produção).
