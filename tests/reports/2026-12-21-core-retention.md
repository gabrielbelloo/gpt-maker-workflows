# 2026-12-21 — Incremento 2.7: retenção de dados (12 meses)

Critério (IMPLEMENTATION_PLAN): retenção apaga só o que passou de 12 meses; importação retomável.
Decisões: D-010, D-059, D-060. Tipos: mock, integração local (Postgres e n8n locais, dados fictícios), prévia real somente leitura.

## Resultado
| Suíte | Tipo | Resultado |
|---|---|---|
| `tests/workflows/retention.test.mjs` | Mock | 5/5 (parâmetros, escopo de teste validado, lote menor só com escopo, rodadas até esvaziar ou 10, aviso diário de itens abertos, resultado) |
| `tests/db/test_retention.py` | Integração local | 6/6 (abaixo) |
| `GPTM \| CORE \| TESTES \| RETENCAO` | Integração local (n8n) | 5/5, execução 1493 |
| Demais suítes de banco | Integração local | 14 + 13 + 8 + 9 + 10 OK (exceção da D-059 para os índices `*_retention` e `maintenance_runs`) |
| Unitários de todos os workflows | Mock | 95/95; `build.py --check` atualizado |
| Prévia no banco real (`retention-preview.sql`, só leitura) | Integração real (leitura) | 0 em todas as tabelas — o sandbox só tem dados desde 2026-12-11 |

### Banco (`test_retention.py`)
1. Migração `0006` desce e sobe; 7 índices `*_retention`; `maintenance_runs` existe.
2. Prévia: conta só o que tem 13 meses (11 meses fica), inclui mensagem sem data de envio pela data de recebimento e atendimento sem início pela data de fim; conta à parte evento na fila e ação pendente; não muda nada.
3. Expurgo: conteúdo apagado e linha mantida (papel, datas); `details` perde só `summary`/`observation`; ação encerrada perde corpo, resumo, observação e resposta, mantém quem aprovou e o desfecho; ação pendente e evento na fila intocados; falhas antigas apagadas; outro cliente intacto; 2ª rodada sem efeito.
4. Lotes de 1: várias rodadas até `more = false`; pedir 1 mês não expurga o que tem 11 (mínimo de 12 no SQL).
5. Conteúdo expurgado não volta: a mesma consulta da sincronização e um UPDATE direto tentam regravar o texto; o trigger mantém nulo e atualiza o resto.
6. Registro em `maintenance_runs` só quando houve expurgo ou sobrou trabalho; meses nunca abaixo de 12.

### n8n (`gptmTestRetenc01`, execução 1493)
Prévia (`dry_run`) conta e não apaga; expurgo do cliente de teste com lote 1 em 2 rodadas; evento na fila mantido; outro cliente intacto; 2ª execução sem efeito; uma linha em `maintenance_runs`. Limpeza: 0 clientes de teste, 0 registros de manutenção, 0 falhas.

## Revisão (`workflow-reviewer`)
Aplicado: observação de atendimento sem `start_at` não era expurgada; `decision_note` e `result` das ações; índices que não serviam à varredura global (agora parciais pela mesma expressão de data); laço de rodadas inexistente (comentário divergente); prévia rodando sempre; `try/catch` que engolia erro; auditoria das contagens (`maintenance_runs`); aviso de itens abertos além do prazo.
Registrado (D-060): regravação de observação/detalhes por até 1 h; evento expurgado não reprocessável; `phoneTag` reversível; autovacuum; planilhas do 2.6b fora do alcance.
Decisão do usuário ("Sim, anonimizar"): contatos sem atividade há 12 meses anonimizados (D-061), testes abaixo.

## Anonimização de contatos (D-061, migração 0007)
| Suíte | Tipo | Resultado |
|---|---|---|
| `tests/db/test_retention.py` | Integração local | 6/6: contato antigo e contato sem datas (pela `updated_at`) anonimizados; contato com atividade recente ou ressincronizado mantido; `chats.context_id` intacto; `interaction_events.context_id` antigo apagado; prévia conta 2 contatos; outro cliente intacto |
| `GPTM \| CORE \| TESTES \| RETENCAO` | Integração local (n8n) | 6/6, execução 1508 |

Revisão do `workflow-reviewer`: anular `chats.context_id` seria cosmético em chats de API (o `contextId` está no próprio `chat_id`, chave em várias tabelas) e atrasaria a correlação de webhooks; essa parte foi retirada e a limitação registrada na D-061, com o adiamento por releituras e a janela de contato ativo só por webhook.
| `retention.test.mjs` | Mock | 5/5 |

## Identificador dos chats (D-064, migração 0008, 2026-12-22)
| Suíte | Tipo | Resultado |
|---|---|---|
| `tests/db/test_retention.py` | Integração local (dados fictícios) | 8/8: mesmo código em chats, mensagens, atendimentos e análises; formatos WhatsApp, API e sem prefixo; atendimento sem linha em `chats`; mantidos os chats com mensagem ou atendimento recente, ação aberta ou análise na fila; lotes; cliente que volta; outro cliente intacto |
| `GPTM \| CORE \| TESTES \| RETENCAO` | Integração local (n8n) | 7/7, execução 1771 |
| `retention.test.mjs` | Mock | 5/5 (95/95 no total) |
| Prévia no banco real | Só leitura | 0 em todas as tabelas; índices `chats_retention` e `interactions_chat_retention` usados no plano |

Revisão feita pelo próprio agente (sem o `workflow-reviewer`).

## Importação dos 90 dias
Já coberta pela primeira execução da sincronização (D-048: `initial_import_days` 90, marca d'água só avança com leitura completa, chats com falha voltam com espera crescente; testado em 2.3). Teste com o token real continua bloqueado (token do workspace do piloto).

## Ativação (2026-12-22, autorizada)
Prévia real repetida antes de ativar: 0 em todas as tabelas. `GPTM | CORE | MANUTENCAO | RETENCAO` publicado e ativo, na versão testada (execução 1771). Primeira execução agendada em 2026-12-22 às 20:17 UTC: sucesso (estatística do n8n), 0 linhas apagadas, 0 falhas.
