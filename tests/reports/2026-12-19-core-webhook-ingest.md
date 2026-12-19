# Relatório de teste — incremento 2.4 (ingestão e normalização de webhooks)

Data: 2026-12-19. Responsável: agente. Ambiente: n8n 3.6.6 e Postgres 18 locais (`n8n-waha-local`).

## Critério (IMPLEMENTATION_PLAN 2.4)
Segredo inválido rejeitado; agente de outro cliente rejeitado; duplicata e fora de ordem; reprocessamento.

## Dados
Fixtures **fictícias** em `tests/fixtures/webhooks/`, montadas a partir dos campos de referência do prompt mestre. Não há amostra real: o contrato (nomes, tipos, formato de datas) é hipótese e será validado no incremento 2.8. Clientes fictícios `WSWEBHOOKTESTE` e `WSWEBHOOKOUTRO`, criados e apagados pelos testes.

## Execução
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `node --test tests/workflows/webhook.test.mjs` | Mock | Todos passam | 11/11 (segredo, evento, contrato, cabeçalhos, respostas, datas, NUL/surrogates, normalização, um item por evento) |
| `python -I tests/db/test_inbound.py` | Integração local (banco descartável) | Todos passam | 8/8: migração down/up; cliente pelo segredo, cliente pausado, agente e workspace de outro cliente; repetidos (ID nativo e hash), fora de ordem, reprocessamento, chat que aparece depois; valores da API prevalecem; desistência após 10 tentativas; evento preso e lote devolvido; status só avança; evento venenoso isolado; recusas 1×/hora |
| `test_core_base.py` / `test_conversations.py` | Integração local | Todos passam | 14/14 e 13/13, após generalizar duas suposições presas à última migração |
| `n8n.py run gptmTestIngest01` (execução 1329, antes da revisão) | Integração local | 23/23 | 23/23 |
| `n8n.py run gptmTestIngest01` (execução 1352, após a revisão) | Integração local | 25/25 | 25/25 — 16 casos de entrada (200/403/400/404, repetidos), 9 aceitos + 3 rejeitados guardados, 7 processados, 1 aguardando o chat, só o evento venenoso recusado e registrado, recusas sem segredo, reprocessamento sem duplicar nem desfazer o fim do atendimento; limpeza completa (clientes, eventos, falhas e restrição temporária removidos) |

## Revisão (`workflow-reviewer`) e correções
| Achado | Correção |
|---|---|
| Evento que o banco recusa derrubava o lote de 200 e reprovava os bons após 10 tentativas (bloqueante) | Gravação um evento por vez (`queryBatching: independently`); só o recusado volta com espera; datas limitadas a 2000–2100 |
| Caminho "Devolver lote" usava função inexistente na expressão (bloqueante) | Mascaramento no Code node `Resumo do lote`; caminho coberto pelo teste (evento venenoso via restrição temporária) |
| Recusas sem autenticação inundavam `processing_failures` | Um registro por motivo por hora (`ingest-refusal.sql`) |
| `\u0000` e surrogates soltos podiam quebrar o JSON e travar a entrega | Limpeza em cada texto (chaves e valores) antes de serializar |
| Status não avançava RUNNING → WAITING | Ordem RUNNING < WAITING < RESOLVED no SQL |
| `usernameAccount` e cabeçalhos (IP, URL com segredo) guardados | `usernameAccount` removido de `details`; cabeçalhos por lista permitida, dos demais só o nome |
| Sem comando para reprocessar `failed` | RUNBOOK |

Registrados sem mudança: deduplicação por hash pode juntar entregas legítimas idênticas (risco a validar com amostra real; `duplicates` conta); vínculo `contextId` → chat é hipótese; retenção de `inbound_events.payload` no 2.7; limite de taxa e de corpo no túnel (2.8); segredo na URL aparece em logs de acesso (rotacionar por cliente).

## Ocorrência
O Docker Desktop reiniciou durante o trabalho e os containers da stack pararam (saída 255). O agente religou só Postgres e n8n. Na recuperação, o n8n refez o tratamento de erros de uma execução antiga de teste (`execution:315`) e gravou uma falha velha em `processing_failures`; o registro foi apagado. A sincronização das 02:00 rodou normalmente.

## LGPD
- `interaction_events.details` sem nome, telefone, e-mail e conta do atendente; resumo e observação (texto livre) seguem a retenção de 12 meses.
- Recusas sem o segredo; falhas mascaradas; workflows não guardam execuções.

## Pendente
- Publicar `GPTM | CORE | INGESTAO | WEBHOOK` e ativar `GPTM | CORE | INGESTAO | NORMALIZACAO` (exige autorização; útil só com webhooks configurados).
- Contrato real: túnel, segredo do sandbox e configuração dos webhooks (2.8, exige autorização).
