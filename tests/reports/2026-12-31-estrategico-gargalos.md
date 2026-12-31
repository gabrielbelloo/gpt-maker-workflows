# Automação 18 — Detector de gargalos operacionais

Data: 2026-12-31. Tipo: mock (lógica), integração local (banco descartável), n8n local com Google falso e leitura (`GET`) de conversas do sandbox. **Nada ativado, nenhuma mensagem enviada, nenhuma chamada ao Google.** Sem IA e sem crédito.

| Critério | Teste | Resultado |
|---|---|---|
| Atendimento sem transferência | banco | Passou |
| Pedido de pessoa sem resposta conta como espera infinita e não some da mediana | unitário, banco, n8n | Passou |
| Menos de 4 semanas de dados: indicadores sim, limite e alerta não | unitário, banco, n8n | Passou |
| Limite reproduzível: o p90 da consulta é igual ao de um cálculo independente em Python | banco | Passou |
| Pedido repetido é o mesmo pedido; conversa devolvida ao agente encerra a espera | banco | Passou |
| Só dias fechados que a sincronização já cobriu; cliente nunca sincronizado não aparece | banco | Passou |
| Fora: tráfego sintético, agentes que não são `analyzed`, outro cliente | banco | Passou |
| Atendimentos da mesma conversa não se misturam | banco | Passou |
| Um alerta por dia, em modo sombra; repetir não muda nada | unitário, n8n | Passou |
| Diferença pequena em tempo curto não alerta (piso configurável) | unitário | Passou |
| Uma linha por dia na planilha, com as colunas da aba | unitário, n8n | Passou |
| Cliente sem alerta nem planilha: falha registrada, os outros seguem | n8n | Passou |
| Sincronização guarda o tipo da notificação e o nome de quem atende, sem apagar valor conhecido | unitário, banco | Passou |
| Retenção apaga o nome de quem não atende há 12 meses | banco | Passou |
| Migração desfeita e refeita | banco | Passou |

- Unitários: 230/230 no total (12 desta automação). Banco: `test_bottlenecks.py` 10/10. n8n: `gptmTestGarga001` 8/8 (execuções 7883 e 7941).
- Regressão no banco: `test_retention.py` 8/8, `test_unresolved.py` 12/12, `test_analysis.py` 9/9, `test_radar.py` 16/16, `test_sheets.py` 7/7, `test_identity.py` 11/11, `test_recovery.py` 19/19, `test_crm.py` 13/13, `test_core_base.py` 14/14, `test_inbound.py` 9/9, `test_actions.py` 10/10, `test_credits.py` 6/6, `test_conversations.py` 13/13 (na 1ª rodada, 2 falhas; ver abaixo).
- Regressão no n8n: `gptmTestSync0001` 9/9 (7929), `gptmTestAcoes001` 8/8 (7965), `gptmTestPlanil01` 8/8 (7975), `gptmTestAnalis01` 10/10 (8014), `gptmTestRetenc01` 7/7 (8026), `gptmTestIdent01` 10/10 (8030), `gptmTestRadar001` 10/10 (8066), `gptmTestCrm00001` 10/10 (8116), `gptmTestRecup001` 10/10 (8165), `gptmTestNaoRes01` 10/10 (8212), `gptmTestCredit01` 8/8 (8256).
- Alterações propositais: 39 (21 na lógica e 18 na consulta). 38 detectadas no fim, 1 delas só depois de reforçar o teste. A outra não muda o resultado: daria fim ao atendimento aberto no dia de hoje, que nunca é mostrado; a variante com efeito (atendimento reaberto) entrou no teste e é detectada.
- Volume: 22.500 atendimentos e 180 mil mensagens em 45 dias, 4,4 s.

## Conversas reais do sandbox
5 conversas de WhatsApp e widget lidas por `GET`, passadas pela sincronização e pela consulta novas em banco descartável, mostrando só números:
- 21 de 21 notificações com tipo; 31 mensagens com nome de atendente; nenhuma falha.
- Em 22/12: 2 pedidos de pessoa, os dois assumidos, mediana de 10,8 min.
- Duas primeiras respostas levaram 5 e 6,7 dias. É real: o canal estava sem agente em 21 e 23/12 e uma pessoa só respondeu em 28/12.

## O que os testes acharam
- `transferAt` não é o pedido de transferência, e sim a última vez que uma pessoa assumiu. A automação 4 dependia dele e não via, pela API, a transferência em que ninguém assumiu. Corrigido, com teste.
- Assumir a conversa sem escrever contava como resposta humana na automação 4. Corrigido, com teste.
- Uma coluna a mais no resultado da gravação de mensagens quebrou dois testes de `test_conversations.py`. Não tinha uso e foi retirada.

## Não testado
- Dados de um cliente real com 4 semanas de histórico: o sandbox não tem agente `analyzed`.
- Aba "Gargalos" na planilha real do Google.
- Transferência direta entre duas pessoas: o tipo de notificação não foi visto.
