# Estratégia de testes

Status: critérios gerais confirmados; cenários por automação detalhados na Fase 1 (2026-12-18), aguardando aprovação do plano.
Procedimentos: skills `integration-testing` e `ai-quality-assurance`. Regras: `.claude/rules/testing.md`.

## Tipos de teste
| Tipo | Uso |
|---|---|
| Mock | Lógica isolada sem serviços externos |
| Fixture | Payloads/respostas reais anonimizados em `tests/fixtures/` |
| Integração real (leitura) | `GET` na API do GPT Maker |
| Homologação | Fluxo completo em modo sombra, com dados reais, sem ações externas |

## Cenários obrigatórios por automação
Caminho feliz · dados incompletos/nulos · evento duplicado (inclusive concorrente) · fora de ordem · reprocessamento · isolamento entre workspaces · falha da API · saída de IA inválida (quando houver IA).

## Cenários específicos por automação (além dos obrigatórios)
| Nº | Cenários | Tipo principal |
|---|---|---|
| CORE | Três envelopes da API; paginação até página vazia; segredo inválido; agente de outro cliente; dois executores disputando o mesmo job; ação aprovada lida duas vezes; `success:false`, mensagem vazia, JSON inválido, evidência que não está na transcrição; `contextId` ≤ 52 | Mock, fixture, integração real (sandbox) |
| 14 | Mês sem consumo; agente novo no meio do mês; dia com 2× a mediana exata (limite); saldo zero; valores somados = `total` da API | Integração real (sandbox) |
| 15 | Telefone com e sem 9º dígito e DDI; mesmo nome com telefones diferentes (não vincula); e-mail com maiúsculas; reversão de vínculo | Fixture |
| 1 | Preço dito só pelo agente não vira orçamento; "isso" como confirmação; sarcasmo; nota exatamente no corte; alerta não repetido na mesma etapa | Fixture + rótulos |
| 16 | Campo editado por humano preservado; confiança 0,79 × 0,8; histórico antes/depois; reenvio ao CRM sem mudança não grava | Fixture |
| 2 | Cliente respondeu antes do envio aprovado (cancela); pedido de não contato; 3ª tentativa bloqueada; falha de janela de 24h → manual | Mock + fixture |
| 4 | "Obrigado" sem solução; encerramento por inatividade após pendência; transferência sem resposta humana; retorno em 7 dias com o mesmo assunto | Fixture + rótulos |
| 7 | Mensagem com duas categorias; categoria nova sugerida não usada antes de aprovada; item sem evidência descartado | Fixture + rótulos |
| 18 | Atendimento sem transferência; sem resposta humana; menos de 4 semanas de dados (sem p90) | Integração real + fixture |
| 21 | Menção a cancelar em tom de brincadeira; reclamações repetidas; contato sem histórico suficiente | Fixture + rótulos |
| 8 | Sem `fromAd`/`referral` → "desconhecida"; ganho só por marcação humana | Fixture |
| 9 | Mesma pergunta com redações diferentes agrupada; pergunta já coberta por treinamento (causa ≠ ausência); nada criado sem aprovação | Fixture + rótulos |
| 10 | Mesma versão do agente → mesmo resultado determinístico; regressão detectada após mudança de treinamento; chats `gptm-lab-*` fora das análises | Integração real (com autorização) |
| 24 | Treinamentos duplicados; intenção sem URL; comportamento contradiz treinamento; nenhuma escrita feita | Integração real (leitura) |

## Critério para produção (decidido no Grill R4-Q8)
1. Testes próprios executados e aprovados, com evidências.
2. Concordância ≥ 80% com ~50 casos rotulados pelo usuário (exceto automação 14).
3. 2 semanas em modo sombra (alertas só para o usuário, sem ação externa).
4. Aprovação expressa do usuário.

## Critérios de aceite individuais (prompt mestre 12.1 + Grill)
| Nº | Critério |
|---|---|
| 1 | Intenção identificada de forma consistente, estruturada, com evidência; nota/etapa coerentes com rótulos |
| 2 | Oportunidades paradas identificadas pela regra (≥50, 3 dias); ações só após aprovação; sem duplicidade de envio; limite de 2 tentativas respeitado |
| 15 | Nenhum vínculo automático fora de telefone/e-mail idênticos; vínculos reversíveis |
| 16 | Campos humanos preservados; limiar 0,8 respeitado; histórico completo |
| 4 | Casos não resolvidos fundamentados; status acompanhável; falsos positivos medidos |
| 7 | Itens rastreáveis à mensagem; categorias aprovadas |
| 8 | Origem só de dados reais; "desconhecida" quando ausente; resultado só por marcação humana |
| 14 | Valores conferem com a API; cálculos reproduzíveis |
| 18 | Indicadores calculados de eventos correlacionados; limites p90 reproduzíveis |
| 21 | Classificação com justificativa e sinais citados |
| 9 | Sugestões com fonte; nada criado sem aprovação |
| 10 | Execução reproduzível; regressões detectadas entre versões |
| 24 | Recomendações fundamentadas; nenhuma mudança aplicada |

## Evidências
| Data | Teste | Tipo | Resultado | Evidência |
|---|---|---|---|---|
| 2026-12-31 | 24 — auditor de agentes | Mock, integração local, n8n com API e Google falsos e integração real (analista, 2027-01-01) | 282/282 unitários (total), 16/16 de banco, 10/10 no n8n (execução 11699), 14 regressões no n8n e 17 suítes de banco sem falha; analista real: 15/16 agentes e 26/27 critérios (execução 11902) | tests/reports/2026-12-31-treinador-auditor.md |
| 2027-01-01 | 9 — fábrica de conhecimento | Mock, integração local, n8n com site, API e Google falsos e leitura real das páginas públicas | 301/301 unitários (total), 34/34 de banco, 12/12 no n8n (execução 12820), 6/6 na leitura real (execução 12270), 15 regressões no n8n e 18 suítes de banco sem falha; analista real: 14/18 casos e 42/48 critérios com a v1 (execução 13059); com a v2 do rascunho, 16/16 casos e 43/43 critérios (execução 13288) | tests/reports/2027-01-01-treinador-conhecimento.md |
| 2026-12-31 | 8 — origem e conversão | Mock, integração local e n8n com Google falso | 262/262 unitários (total), 11/11 de banco, 10/10 no n8n (execução 11018), 13 regressões no n8n e 16 suítes de banco sem falha; contagens iguais às de um cálculo à parte | tests/reports/2026-12-31-estrategico-origem.md |
| 2026-12-31 | 21 — alerta de churn | Mock, integração local, n8n com Google falso e integração real (analista) | 255/255 unitários (total), 17/17 de banco, 9/9 no n8n (execução 10217), 12 regressões no n8n e 15 suítes de banco sem falha no fim; analista real: 19/20 conversas e 49/50 critérios (execução 10369) | tests/reports/2026-12-31-estrategico-churn.md |
| 2026-12-31 | 7 — voz do cliente | Mock, integração local, n8n com Google falso e integração real (analista) | 245/245 unitários (total), 15/15 de banco, 10/10 no n8n (execução 9099), 11 regressões no n8n sem falha; analista real: 15/16 conversas e 32/33 critérios (execução 9437) | tests/reports/2026-12-31-estrategico-voc.md |
| 2026-12-31 | 18 — gargalos operacionais | Mock, integração local, n8n com Google falso e leitura (`GET`) de conversas do sandbox | 230/230 unitários (total), 10/10 de banco, 8/8 no n8n (execução 7941), 11 regressões no n8n sem falha; p90 igual ao de um cálculo independente | tests/reports/2026-12-31-estrategico-gargalos.md |
| 2026-12-30 | 2 — recuperador | Mock, integração local, n8n com Google e API do GPT Maker falsos e integração real (analista) | 203/203 unitários (total), 18/18 de banco, 10/10 no n8n (execução 5838), conferência antes do envio 8/8 (execução 5822); analista real: 15/15 conversas e 39/39 critérios (execução 6148); `send-message` real ainda não testado | `tests/reports/2026-12-30-vendedor-recuperador.md` |
| 2026-12-30 | 16 — CRM automático | Mock, integração local, n8n com Google falso e integração real (analista) | 189/189 unitários (total), 13/13 de banco, 10/10 no n8n (execução 5334); analista real: 13/14 conversas e 64/66 critérios (execução 5648) | `tests/reports/2026-12-30-vendedor-crm.md` |
| 2026-12-30 | 1 — radar de intenção | Mock, integração local, n8n com Google falso e integração real (analista) | 174/174 unitários (total), 16/16 de banco, 10/10 no n8n; analista real: v1 16/18 conversas (execução 4733), v2 20/22 conversas e 91/93 critérios (execução 5207) | `tests/reports/2026-12-30-vendedor-radar.md` |
| 2026-12-30 | 15 — identidade única | Mock, integração local e n8n com Google falso | 17/17 unitários, 11/11 de banco, 10/10 no n8n (execução 4203) | `tests/reports/2026-12-30-vendedor-identity.md` |
| 2026-12-30 | 2.6b — planilha com o Google real | Homologação (linhas fictícias na planilha real) + relatório real | 9/9 no n8n (execução 3982): textos preservados, decisões digitadas, linha adulterada recusada, repetição sem efeito, linhas de teste removidas | `tests/reports/2026-12-29-core-sheets.md` |
| 2026-12-29 | 2.6b — planilha e aprovações | Mock (Google falso) + integração local (dados fictícios) | 129/129 unitários; 7/7 e 10/10 de banco; 8/8 e 8/8 no n8n; Google real não testado | `tests/reports/2026-12-29-core-sheets.md` |
| 2026-12-22 | Automação 14 — consumo de créditos | Mock + integração local + integração real (leitura) | 116/116 unitários; 5/5 de banco; 7/7 no n8n; sandbox: soma igual à da API | `tests/reports/2026-12-22-a14-credits.md` |
| 2026-12-19 | 2.4 — ingestão e normalização de webhooks | Mock + integração local (fixtures fictícias) | 11/11 unitários; 8/8 de banco; 25/25 no n8n (segredo, outro cliente, repetidos, fora de ordem, reprocessamento, evento venenoso) | `tests/reports/2026-12-19-core-webhook-ingest.md` |
| 2026-12-19 | 2.5 — agente analista (fila, EXECUTOR, CHAMADA) | Mock + integração local sem HTTP (dados fictícios) | 31/31 do analista e 19/19 do cliente; 9/9 de banco (espera, dois executores, desfechos, presos, isolamento); 10/10 no n8n; com autorização (2026-12-21): cliente novo publicado, leituras 8/8, sincronização 9/9 e analista real 5/5 (1 chamada, válida na primeira) | [tests/reports/2026-12-19-core-analyst.md](../../tests/reports/2026-12-19-core-analyst.md) |
| 2026-12-21 | 2.7 — retenção de dados (12 meses) | Mock + integração local (dados fictícios) + prévia real só leitura | 5/5 unitários; 6/6 de banco (prazo nos limites, linha mantida, encerrados × abertos, isolamento, lotes, mínimo de 12 meses, texto não volta pela sincronização, registro); 5/5 no n8n; com a anonimização de contatos (D-061): 6/6 de banco, 6/6 no n8n (execução 1508); com a troca do identificador dos chats (D-064, 2026-12-22): 8/8 de banco, 7/7 no n8n (execução 1771); prévia real: 0 em todas as tabelas | [tests/reports/2026-12-21-core-retention.md](../../tests/reports/2026-12-21-core-retention.md) |
| 2026-12-21 | 2.6a — ações externas (alerta, executor, decisões) | Mock + integração local sem HTTP (dados fictícios) | 8/8 das ações e 23/23 do cliente; 10/10 de banco (idempotência, dois executores, marcação única de envio, presos, decisões, isolamento); 8/8 no n8n | [tests/reports/2026-12-21-core-actions.md](../../tests/reports/2026-12-21-core-actions.md) |
| 2026-12-18 | 2.3 — conversas e sincronização pela API | Mock + integração local + integração real (leitura) | 33/33 unitários; 13/13 e 14/14 de banco; 9/9 no sandbox (1ª completa, 2ª incremental, sem duplicar); trava testada | `tests/reports/2026-12-18-core-sync-api.md` |
| 2026-12-18 | 2.2 — cliente GPT Maker e tratamento de erros | Mock + integração real (leitura) | 20/20 unitários; 8/8 no sandbox; 2/2 no tratamento de erros | `tests/reports/2026-12-18-core-gptmaker-client.md` |
| 2026-12-18 | 2.1 — banco base do CORE (migração, cadastro, backup/restauração) | Integração local | 14/14 testes; restauração 7/7 tabelas | `tests/reports/2026-12-18-core-db-base.md` |
| 2026-12-18 | PoC analista — benchmark de modelos | Integração real (fictício) | 15 modelos, 26 casos; `GPT_6_LUNA` 100% | `tests/reports/2026-12-18-analyst-model-benchmark.md` |
