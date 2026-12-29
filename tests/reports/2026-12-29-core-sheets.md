# Planilha: aprovações e relatório semanal (2.6b)

Data: 2026-12-29. Tipo: mock (Google falso) e integração local, com dados fictícios. **Nenhuma chamada ao Google real**: a credencial ainda não existe.

| Critério (IMPLEMENTATION_PLAN, 2.6b) | Resultado |
|---|---|
| Aprovação lida da planilha executada uma vez, mesmo com leitura repetida | Passou: a ação aprovada teve 1 tentativa depois de 2 leituras e 2 passagens do executor. A tentativa foi recusada antes do HTTP, de propósito (credencial inexistente) |
| Linha adulterada recusada | Passou: alteração em qualquer coluna do sistema não aprova, a linha é restaurada e pede nova decisão |
| Alerta real recebido uma vez | Passou: ver `2026-12-29-core-alert-real.md` |

| Suíte | Resultado |
|---|---|
| `node --test tests/workflows/*.test.mjs` | 129/129 (13 novos) |
| `tests/db/test_sheets.py` | 7/7: isolamento entre clientes, saída após 30 dias, limite de 500, decisão repetida, falha uma vez por hora |
| `tests/db/test_actions.py` | 10/10 |
| `gptmTestPlanil01` (execução 2458) | 8/8 |
| `gptmTestCredit01` (execução 2490) | 8/8, com uma linha por semana mesmo repetindo |
| `gptmTestErrosTr1` (execução 2515) | 2/2, com o tratamento de erros alterado |

Os testes também foram conferidos com 5 defeitos colocados de propósito (sem conferência da linha, sem limpar a decisão, linhas repetidas valendo, texto como fórmula, exclusão na ordem errada): todos foram detectados.

Dados de teste removidos do banco ao fim de cada cenário.

## Só o teste real confirma
- Login OAuth e renovação do acesso pelo node HTTP.
- Texto começando com `=` enviado como `stringValue` continua texto. Se virasse fórmula, a linha não conferiria e a aprovação seria recusada.
- Criação da aba, lista de opções e aviso de proteção como a pessoa os vê.
