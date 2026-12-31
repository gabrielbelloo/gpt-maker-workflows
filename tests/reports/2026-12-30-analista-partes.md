# Analista — conversas longas em partes (D-077)

Data: 2026-12-30. Tipo: integração real com o analista do sandbox (autorizada) e mock (lógica e n8n). Dados fictícios. Nada ativado, nenhuma mensagem a clientes.

## Teste com o analista real
Limite autorizado: 20 `add-message`, 8 análises e 30 créditos. Usado: 20, 4 e 4 (1.691 → 1.687).

| O que foi testado | Resultado |
|---|---|
| Guardar um texto gasta crédito ou gera resposta? | Não: 0 crédito em 20 chamadas, resposta `{"success": true}`, nenhuma mensagem do agente |
| A IA enxerga o que foi guardado? | Sim: devolveu o código que só estava na parte guardada |
| `add-message` tem o mesmo corte? | Sim: texto de 5.999 caracteres guardado com 4.196 |
| Atendimento de 28 mensagens (3 partes), resolvido no fim | `resolved`, confiança 0,98, citando a primeira e a última mensagem |
| O mesmo atendimento, sem retorno no fim | `unresolved`, pendente com a empresa, confiança 0,99, citando a primeira e as duas últimas |
| 12 partes de cerca de 3.800 caracteres (46 mil), um código em cada | 12 de 12 códigos certos |

## Testes sem chamada externa
- Unitários: 218/218 (7 novos). 18 erros plantados na divisão e no cliente da API, todos detectados.
- n8n: `gptmTestPartes01` 5/5 (execução 6966), com o cliente da API trocado pelo falso.
- Regressão no n8n: `gptmTestAnalis01` 10/10 (6987), `gptmTestConfer01` 8/8 (6998) e `gptmTestGptmCli1` 8/8 (7011, só leituras no sandbox).

## Limites
- Dados do cliente em partes: com a IA real, só listas pequenas (os atendimentos anteriores dos dois casos "voltou", lidos certo). Uma lista grande de produtos ainda não foi testada com ela.
- Acima de 12 partes não foi testado: as mensagens mais antigas ficam de fora.
- Caminho completo (n8n → cliente publicado → GPT Maker) testado em 2026-12-31 (UTC), depois de republicar o `GPTMAKER | CLIENTE`: 20 atendimentos, 19 deles em partes, nenhum cortado (execução 7144 da automação 4).
