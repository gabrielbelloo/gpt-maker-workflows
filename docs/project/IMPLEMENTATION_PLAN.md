# Plano de implementação

Status: **esqueleto de fases aprovado**; o plano detalhado será produzido ao fim da Fase 1 e submetido à aprovação.
A ordem foi ajustada por decisão do usuário: automação 14 logo após a infraestrutura.

| Fase | Conteúdo | Estado |
|---|---|---|
| 1 | Investigação e planejamento: ambiente, n8n, banco, API, webhooks, PoC do analista; diagnóstico, viabilidade das 13, arquitetura, modelo de dados, riscos, plano, testes, critérios de aceite | Não iniciado |
| 2 | Infraestrutura compartilhada (CORE): ingestão de webhooks, normalização, persistência, cliente da API, chamada ao analista, idempotência, logs, erros, configuração por cliente, fila de aprovação no Sheets, alertas, importação do histórico | Não iniciado |
| 3 | Automação 14 — Créditos | Não iniciado |
| 4 | Vendedor — 1, 2, 15, 16 (+ adaptador HubSpot de homologação) | Não iniciado |
| 5 | Atendente — 4 | Não iniciado |
| 6 | Estratégico — 7, 8, 18, 21 | Não iniciado |
| 7 | Treinador — 9, 10, 24 | Não iniciado |
| 8 | Integração e homologação (rótulos ≥80%, 2 semanas em modo sombra) | Não iniciado |
| 9 | Preparação para produção (hospedagem, backups, runbook, plano de implantação) | Não iniciado |

## Fase 1 — atividades previstas
1. Stack local: aplicar ajustes autorizados em branch do repo `n8n-waha-local`; subir; registrar versões (n8n, node GPT Maker, Postgres, WAHA).
2. Confirmar instalação do node `@gptmaker/n8n-nodes-gptmaker` e suas operações na versão instalada.
3. Ler a conta GPT Maker (GET): workspaces, agentes, configurações, canais, webhooks atuais, créditos, amostra de chats/interações.
4. PoC do analista (autorizada): 1 agente de teste, ~20 chamadas fictícias — medir latência, aderência a JSON, consumo, efeitos colaterais (chats criados, webhooks disparados).
5. Capturar amostras de webhooks (exige autorização específica para configurar URL em um agente).
6. Produzir diagnóstico, matriz de viabilidade, arquitetura, modelo de dados, riscos, plano detalhado, estratégia de testes e critérios de aceite.
7. Apresentar ao usuário e **aguardar autorização expressa** para a Fase 2.
