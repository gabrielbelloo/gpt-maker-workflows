# Amostras reais de webhooks (2.8) — 2026-12-22

- **Tipo**: homologação (sandbox, canal de teste Z_API ligado temporariamente ao analista) + integração local + mock.
- **Critério**: os 6 eventos chegam pelo túnel, são gravados uma vez, normalizados sem falha e batem com o contrato de referência.

| Verificação | Esperado | Obtido |
|---|---|---|
| Eventos recebidos | 6 tipos | 6 tipos, 23 eventos, 0 repetidos, 0 falhas |
| Campos × referência | Iguais | Iguais nos 6 |
| Anonimização das fixtures | 0 dados pessoais | 0 em 23 |
| `webhook.test.mjs` com as amostras | Sem falha de contrato | Passou (97/97 no total) |
| `tests/db/test_inbound.py` | Repetição só em 10 min | 9/9 |
| `GPTM \| CORE \| TESTES \| INGESTAO` | Sem regressão | 25/25, execução 1815 |

**Problemas encontrados e corrigidos (D-065)**: deduplicação sem prazo de eventos sem data; mensagens internas gravadas como conversa.
**Limites**: um canal, um agente; sem anexos; 1 ou 2 amostras em 5 dos 6 eventos (meta: 5). Versões corrigidas publicadas às 19:55 UTC (código novo conferido na versão ativa); em seguida, 21 eventos reais:

| Verificação (versão nova) | Resultado |
|---|---|
| Mensagens internas | Nenhuma das internas foi gravada; ficaram 4 respostas do agente e 4 mensagens do cliente |
| Foto e áudio | Gravados com o link em `messages.media` |
| Transferência repetida com corpo idêntico | Confirmada: 3ª transferência, 11 min depois da 2ª e com corpo idêntico, entrou como evento novo (na versão antiga seria descartada) |

Total ao encerrar: 52 eventos, 0 repetidos, 0 falhas, 0 dados pessoais nas fixtures.
