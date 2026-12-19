# Teste — incremento 2.3: conversas e sincronização pela API

Data: 2026-12-18 · n8n 3.6.6 local · Postgres `gptm_intel` · Dados: sandbox `3FD62463…` (tráfego dos testes de analista; só GET) e fixtures fictícias.

## Critério (IMPLEMENTATION_PLAN 2.3)
Sincroniza os ~479 atendimentos do sandbox; segunda execução não duplica; tráfego sintético marcado. Mais: incremental para na marca d'água, nenhuma falha, isolamento entre clientes, eventos fora de ordem não retrocedem dados.

## Execução
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `node --test tests/workflows/*.test.mjs` (3 arquivos) | Mock | Todos passam | 29/29 (sync 7, cliente 16, erros 6) |
| `python -I tests/db/test_conversations.py` | Integração local (banco descartável) | Todos passam | 9/9 — migração ida/volta; upsert idempotente; sintético por contextId e por papel do agente; papel do agente preservado; status do atendimento atualizado; contato não perde dados; chat fora de ordem não retrocede; mensagens pendentes e retomada; mensagem de webhook preserva origem e anúncio; marcas não retrocedem; atendimento aberto mais antigo; isolamento e FK de cliente; índices começam por `workspace_id` |
| `python -I tests/db/test_core_base.py` | Integração local | Sem regressão | ver abaixo |
| `db/migrate.py up` no `gptm_intel` | Local | 0002 aplicada | Aplicada |
| `n8n.py run gptmTestSync0001` (execução 319, banco vazio) | Integração real (leitura) | Leitura completa | 1ª: 479 atendimentos, 475 chats (475 sintéticos), 1.728 mensagens de 475 chats, 473 contatos, 1 agente, 4 canais, 0 pendentes, 2 marcas, 0 falhas. 2ª: nada duplicado. **Falhou** o caso incremental: 2ª releu os 475 chats |
| Correção | — | — | Postgres devolve `bigint` como texto ao n8n; `planRequests` só aceitava número e não aplicava a marca d'água. Corrigido (`num()`), com teste unitário |
| `n8n.py run gptmTestSync0001` (execução 816) | Integração real (leitura) | 9/9 | 9/9 — as duas execuções leram só a 1ª página de chats (100) e pararam na marca; nenhuma mensagem rebuscada; contagens iguais; 0 falhas |
| `node --test` (3 arquivos), após a revisão | Mock | Todos passam | 33/33 (sincronização 11, cliente 16, erros 6) |
| `test_conversations.py` / `test_core_base.py`, após a revisão | Integração local | Todos passam | 13/13 e 14/14 (novos: espera entre tentativas, chat sem data, nulo não apaga, trava por cliente, marca futura, status desconhecido) |
| `n8n.py run gptmTestSync0001` (execução 827, migração 0002 refeita, banco vazio) | Integração real (leitura) | 9/9 | 9/9 — 1ª: 479 atendimentos, 475 chats, mensagens em 19 lotes, 475/475 chats concluídos, 1.728 mensagens, 0 falhas; 2ª: parou na 1ª página de chats, 0 mensagens rebuscadas, nada duplicado, trava liberada |
| Trava segurada à mão + `n8n.py run gptmTestSync0001` (execução 1313) | Integração local | Sincronização ignorada | `{"ok": true, "skipped": "locked"}`, nada lido (a conferência do teste quebra por não haver resumo — esperado) |

Duração da leitura completa (475 chats + mensagens): ~2 min. Atendimentos: os 479 são relidos a cada hora enquanto estiverem dentro da janela de 72 h (todos são de 2026-12-18).

## Ativação (2026-12-19, autorizada pelo usuário)
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `publish:workflow` de `gptmCoreSyncWs01` e `gptmCoreSyncApi1` | Integração local | Publicados na versão atual; gatilho registrado sem reiniciar | Log do n8n: "Activated trigger node \"A cada hora\"" e agenda durável criada (`22 0 */1 * * *`, próxima 01:00:22 UTC) |
| 1ª execução agendada (01:00:22 UTC) | Integração real (leitura) | Sincronização incremental sem falhas, trava liberada | Marcas d'água com `last_run_at` 01:00:27 (≈5 s); trava liberada; 0 falhas; contagens iguais (475 chats, 1.728 mensagens, 479 atendimentos); 0 chats pendentes |

## Revisão (`workflow-reviewer`) e correções
| Achado | Correção |
|---|---|
| Data futura empurrava a marca d'água e faria pular dados | Datas além de agora + 1 min ignoradas no cálculo; SQL limita a `now()` mantendo NULL como NULL (`LEAST` ignora NULL — bug pego pelo teste de banco) |
| Chat marcado como sincronizado com histórico incompleto | Cliente informa `ended_by`; chat só é concluído se chegou a `sequence` 1 ou à última mensagem gravada |
| Um registro com NUL ou um lote grande derrubava tudo | NUL removido; mensagens em lotes de 25 chats, cada lote gravado e marcado; falha de gravação adia só aquele lote |
| Chat com falha permanente repetia toda hora | `messages_sync_attempts`/`messages_sync_next_at`: espera de 1 h a 24 h |
| Atendimento aberto antigo ou com status nulo prendia a janela | Só `RUNNING`/`WAITING`, no máximo 30 dias |
| 1ª execução importava todo o histórico | `initial_import_days` = 90 |
| Execuções sobrepostas | Trava por cliente (`sync_locks`, 55 min) e tempo-limite |
| Respostas casadas pela posição | Cliente devolve `ref`; a normalização casa por ela |
| ID do chat (pode ser telefone) nas falhas | Hash curto `chat#<fnv1a>`; referência estável sem ID da execução |
| Nulo da API sobrescrevia valor conhecido | `COALESCE` em chats, atendimentos e mensagens |
| Configuração por cliente sem validação | `syncConfig` com intervalo por chave |
| Falha de cliente engolida no agendador | Nó "Falhas de cliente" registra os itens com erro |

Não alterados (registrados): mensagens de tráfego sintético continuam sendo gravadas (D-049); retomada de leitura truncada e proteção contra "ressuscitar" texto apagado pela retenção ficam no incremento 2.7; reclassificar chats quando um agente muda de papel fica para quando isso acontecer.

## LGPD
- Subexecuções do cliente guardam só o pedido (sem `runData`); o workflow de sincronização não guarda execuções.
- O resumo devolvido e as falhas não têm texto de mensagem nem contato.

## Pendente
- Retomada de leitura truncada (mais de 1.000 páginas) e proteção contra texto apagado pela retenção: incremento 2.7.
