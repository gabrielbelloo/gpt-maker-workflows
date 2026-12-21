# Relatório de teste — incremento 2.5 (agente analista: fila, EXECUTOR e CHAMADA)

Data: 2026-12-19. Responsável: agente. Ambiente: n8n 3.6.6 e Postgres 18 locais (`n8n-waha-local`).

## Critério (IMPLEMENTATION_PLAN 2.5)
Espera de ociosidade; concorrência (dois executores, um job); `success:false`, mensagem vazia, JSON inválido, evidência inexistente.

## Dados
Conversas e clientes **fictícios** (`WSANALISETESTE`, `WSANALISTATESTE`, `WSANALISTASEMCRED`), criados e apagados pelos testes. Prompt `teste_infra` (só infraestrutura, não é automação de negócio).

## Execução
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `node --test tests/workflows/analyst.test.mjs` | Mock | Todos passam | 31/31: pedido (IDs curtos, contextId, cliente com `return_errors`), sem chamada (config, prompt, tarefa desligada, workspace não permitido, sem texto), resposta válida, cerca/texto em volta, `success:false` (nova chamada → `retry`), mensagem vazia, JSON/schema inválido, campo extra, evidência inexistente (ID, trecho, protótipo `constructor`/`toString`/`__proto__`, trecho curto, nula, objeto aninhado), segunda chamada válida, descarte de itens, transitório → `retry`, permanente → `failed`, mascaramento de erro e de trecho, consolidação e eventos de falha |
| `node --test tests/workflows/gptmaker-client.test.mjs` | Mock | Todos passam | 19/19, incluindo a única escrita: conversa só com agente analista do workspace, `contextId` do analista, body restrito; outro POST/DELETE, `send-message`, `trainings`, `phone`, `callbackUrl`, query e paginação recusados; sem nova tentativa em escrita |
| `python -I tests/db/test_analysis.py` | Integração local (banco descartável) | Todos passam | 9/9: migração down/up e índices por `workspace_id`; espera de 15 min, reprogramação por mensagem do cliente (a do agente não reprograma); sintético, API, prefixo `gptm-lab-`, agente de laboratório, agente desconhecido, mensagem antiga, cliente sem tarefas, tarefa desligada, nome inválido, cliente pausado e `idle_minutes` por cliente; fim de atendimento na hora e uma vez; **dois executores simultâneos nunca dividem um job**; teto global; cliente pausado não é reivindicado; mesmo ID como chat e atendimento; desfechos `done`/`failed`/`retry`/`skipped` e idempotência; preso sem tentativas encerrado e listado; janela do atendimento, workspace de análise permitido e tarefa desligada nos assuntos; nunca mistura clientes |
| Demais suítes de banco (`test_core_base`, `test_conversations`, `test_inbound`) | Integração local | Todos passam | 14/14, 13/13, 8/8 |
| `n8n.py run gptmTestAnalis01` (execuções 1409 e 1419) | Integração local, **sem HTTP** | 9/9 e 10/10 | 9/9 (antes da revisão) e 10/10 (depois): agendamento, espera, conversa vencida → cliente recusa por falta de credencial antes do HTTP → `failed` com `analyst_runs`; prompt inexistente → `failed`; sem texto → `skipped`; preso encerrado; falhas registradas com o cliente e sem texto de conversa; 2ª execução não faz nada; mensagem nova reabre a conversa com nova espera; limpeza completa |
| `n8n.py run gptmTestGptmCli1` (execução 1442, 2026-12-21) | Integração real (leitura, sandbox) com o cliente novo | 8/8 | 8/8 — leituras inalteradas (479 atendimentos em 6 páginas) |
| `n8n.py run gptmTestSync0001` (execução 1452, 2026-12-21) | Integração real (leitura) pelo cliente novo **publicado** | 9/9 | 9/9 — 479 atendimentos, 475 chats, 1.728 mensagens, sem duplicar; a sincronização agendada de 2026-12-19 04:00 UTC também já rodou com ele sem falhas |
| `n8n.py run gptmTestAnaReal1` (execução 1463, 2026-12-21) | Integração real (escrita no sandbox, **autorizada pelo usuário**) | 5/5 | 5/5 — conversa fictícia → 1 job `done` com **1 chamada** (válida na primeira, 5,1 s, nenhum item descartado), `contextId` `gptm-analyst-…`, as duas perguntas do cliente (entrega em Curitiba, frete acima de R$ 300) com evidência literal apontando para `M-R1` e `M-R3`, `confidence` 1; dados locais apagados no fim |

## Revisão (`workflow-reviewer`) e correções
| Achado | Correção |
|---|---|
| Evidência pelo protótipo do objeto (`message_id: "constructor"`) e campo extra `constructor` passavam | Só chaves próprias (`hasOwnProperty`) em mapas, schema e prompts; testes com `constructor`, `toString`, `__proto__` |
| Evidência frouxa: trecho de 1 caractere, `evidence` nula derrubava o Code node, objeto aninhado não conferido | Mínimo de 3 caracteres; `Array.isArray`; toda chave `evidence` conferida em qualquer nível |
| Job preso sem tentativas virava `failed` sem registro | `analysis-expire.sql` antes de reivindicar, com registro de falhas |
| Lote gravado só no fim (análises e créditos perdidos se a execução parasse) | Um job por vez, com gravação imediata |
| Sem teto global de concorrência | Teto de 3 simultâneas descontando as em execução, com trava consultiva |
| Claim pegava job de cliente pausado; tarefa desligada virava falha | Claim só de clientes ativos; tarefa desligada → `skipped` |
| Corrida entre agendamento e `retry` podia violar o índice de pendente único e abortar a gravação | `retry` fecha o job e cria outro com `ON CONFLICT DO NOTHING` |
| Trecho literal com dados pessoais em `analyst_runs.output` | Trecho mascarado ao gravar; retenção de 12 meses registrada (purga no 2.7) |
| `analysis_workspace_id` de um cliente podia apontar para o workspace de outro | Só o próprio workspace ou um `tenants.analysis_host` (sandbox, seed `0003`) |
| Menores: `subject_type` fora da unicidade; `success:false` descartava a análise; limites espalhados; `Math.random` | `subject_type` no índice e nas conferências; `success:false` repetido → `retry`; `EXECUTOR_LIMITS` num lugar; `crypto.getRandomValues` quando houver |

Registrados sem mudança (D-055): fila sem rodízio entre clientes; limites não configuráveis por cliente; fim do job sem conferir o dono da trava; carga inicial ao ligar uma tarefa; transcrição sem mascarar para o analista.

## Ocorrência
Importar a versão nova do cliente CORE **despublicou** o cliente publicado (a CHAMADA respondeu "Workflow is not active"); a sincronização de hora em hora também o usa. O agente importou e publicou de volta a versão da `main` (só leitura) às ~02:45 UTC, antes da sincronização das 03:00; nenhuma sincronização falhou. A versão nova do cliente (com a conversa do analista) **não está publicada**. RUNBOOK e README corrigidos (antes diziam que a versão publicada continuava rodando).

## LGPD
- Transcrição vai ao analista sem mascarar (a evidência precisa ser literal), só para workspace próprio ou de análise; IDs reais das mensagens não vão ao modelo.
- Erros (`analyst_runs.error`, `last_error`, `processing_failures`) e trechos de evidência gravados com e-mail e telefone mascarados; workflows não guardam execuções.

## Autorização e publicação (2026-12-19/21)
Usuário autorizou publicar a versão nova do cliente e rodar o teste real. Cliente publicado no n8n local (commit `734e32f`), conferido com o teste de leitura, a sincronização e o teste real acima. O teste de leitura do cliente deixa um registro de falha proposital em `processing_failures` (caso "caminho inválido", agora que o cliente publicado tem o tratamento de erros); foi apagado (id 23).

Ocorrência: o Docker parou de novo (containers com saída 255; n8n "Last session crashed"). O agente religou só Postgres e n8n em 2026-12-21; o agendador da sincronização voltou sozinho. Última sincronização antes da parada: 2026-12-19 04:00 UTC, sem falhas registradas.

## Pendente
- Ativar o EXECUTOR: só quando houver tarefa de negócio configurada (Fase 3); exige autorização.
