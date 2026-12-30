# Planilha: aprovações e relatório semanal (2.6b)

Data: 2026-12-29 (Google falso) e 2026-12-30 (Google real, última seção). A primeira parte é mock e integração local, com dados fictícios e sem chamada ao Google.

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

## Google real — 2026-12-30

`gptmTestPlanRea1`, execução 3982: 9/9. Cliente e pedidos fictícios na planilha do sandbox; a decisão foi escrita pela API como texto digitado (`USER_ENTERED`), não por uma pessoa na tela.

| Critério | Resultado |
|---|---|
| Criar a aba e escrever 9 pedidos | Passou |
| Reler sem mudança: nenhuma célula diferente | Passou, com textos começando com `=`, `+`, aspa e espaço, número com zeros, data, emoji e quebras de linha |
| Aprovar e rejeitar digitando | Passou, uma vez só |
| Linha adulterada | Recusada, restaurada, decisão limpa e aviso |
| Linhas de teste removidas da planilha e do banco | Passou |
| Relatório real de créditos, duas vezes | Uma linha: semana de 21 a 27/12, 234 créditos; a repetição não mudou nada |

Renovação do acesso: o login foi às 15:38 UTC; às 16:39 UTC o n8n renovou o acesso sozinho, numa leitura agendada, sem falha registrada até 16:47.

Ainda não verificado: aparência das abas na tela e uma decisão feita por uma pessoa pela lista.
