# Relatório de teste — incremento 2.6a (ações externas: alerta, executor, decisões)

Data: 2026-12-21. Responsável: agente. Ambiente: n8n 3.6.6 e Postgres 18 locais (`n8n-waha-local`).

## Critério (IMPLEMENTATION_PLAN 2.6a)
Ação aprovada executada uma vez mesmo com execuções sobrepostas; alerta deduplicado; incerta nunca repetida.

## Dados
Clientes, telefones (`55119000000xx`), canais e chats **fictícios** (`WSACAOTESTE`, `WSACAOOUTRO`, `WSACAOSEMCFG`), criados e apagados pelos testes. Nenhuma chamada HTTP de escrita: o cliente de teste não tem credencial e o cliente CORE recusa antes do HTTP.

## Execução
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `node --test tests/workflows/actions.test.mjs` | Mock | Todos passam | 8/8: modo sombra (só `shadow_recipients`, prefixo, sem telefone repetido, telefone fora da chave), fora da sombra, recusas (configuração, destinatário, provedor, canal, entradas), mensagem sempre com aprovação, decisões da planilha (só linhas completas; `policy:` recusado), pedido só com `action_id` + `claim_token`, desfechos (`executed`, `failed` incluindo 429, `uncertain` para 5xx/timeout/erro do subworkflow), eventos mascarados |
| `node --test tests/workflows/gptmaker-client.test.mjs` | Mock | Todos passam | 23/23, incluindo a escrita por ação: só quem venceu a marcação envia; modo vigente na hora do envio (sombra × normal, prefixo); canal e destinatário da configuração; mensagem só com aprovação humana e chat do workspace; body restrito; sem nova tentativa |
| `python -I tests/db/test_actions.py` | Integração local (banco descartável) | Todos passam | 10/10: migração down/up, índices por `workspace_id`, CHECKs (aprovação e `policy:` só em alerta); criação idempotente (mesma chave no lote e em outra chamada), outro cliente, cliente pausado; limite de alertas por hora por cliente; decisões com código de conferência, outro cliente, não pendente, vencida, repetida, rejeição vence; **dois executores simultâneos nunca pegam a mesma ação**; desfecho gravado uma vez e `not_recorded` avisado; `sending` preso → `uncertain`, `executing` preso → fila até 3 vezes → `failed`; resultado tardio fecha a incerta; **consulta do cliente marca `sending` uma única vez** (token errado, outro workspace e segunda chamada não vencem); chat de outro workspace não reconhecido |
| Demais suítes de banco | Integração local | Todos passam | 14/14, 13/13, 8/8, 9/9 |
| `n8n.py run gptmTestAcoes001` (execuções 1467 e 1475) | Integração local, **sem HTTP** | 8/8 | 8/8 (antes e depois da revisão): alerta em sombra; pedidos inválidos recusados; alerta repetido não duplica; envio interrompido → incerto, reivindicada sem envio → fila, vencida → expirada; alerta e reenfileirada recusados antes do HTTP → `failed`; pendente de aprovação intocada; 3 falhas registradas com o cliente e sem telefone; 2ª execução não faz nada; limpeza completa |

Unitários no total: 90/90.

## Revisão (`workflow-reviewer`) e correções
| Achado | Correção |
|---|---|
| Sem posse da trava: outra chamada ao cliente com o mesmo `action_id` enviaria de novo | Cliente marca `executing → sending` de forma atômica com o `claim_token` da reivindicação; só uma chamada vence; teste de banco cobre |
| Modo sombra e destinatários não conferidos na hora do envio | Cliente usa a lista do modo vigente e exige o prefixo em sombra |
| `send_message` sem conferir que o chat é do workspace | Cliente exige o chat em `chats` do mesmo workspace |
| Aprovação humana = "não começa com `policy:`" sem garantia no banco | CHECK: `policy:` só em alerta sem aprovação; `policy:` recusado nas decisões |
| Resultado tardio descartado em silêncio | `finish` fecha a incerta por trava vencida com o resultado real; o que não fecha vira `not_recorded` e é registrado |
| Teste executava a fila global e apagava falhas de qualquer cliente | `only_workspace` no executor de teste; limpeza só dos clientes fictícios |
| Telefone em texto claro na chave de idempotência | Pseudônimo de 8 hex |
| Menores: decisões repetidas no SQL, `created` duplicado no lote, `expires_at` na execução, 429 como incerto, presos que nunca enviaram ficavam incertos | Corrigidos |

Registrados sem mudança (D-058): responsável da planilha não autenticado; limite por hora sem trava; `suppressed` guarda a chave; pseudônimo reversível.

## LGPD
Telefones e textos só no `payload` (retenção de 12 meses, 2.7); chave, resumo, erros e registros de falha sem telefone/e-mail; resposta do serviço guardada só com status e IDs.

## Pendente (2.6b)
Credencial Google e planilha (`SAIDA | SHEETS`, `APROVACAO | LEITURA`); canal `GPTM | ALERTAS` conectado e telefone de sombra; publicar a versão nova do cliente CORE e o `SAIDA | ALERTA`, ativar o `ACAO | EXECUTOR` e enviar um alerta real em modo sombra — tudo com autorização.
