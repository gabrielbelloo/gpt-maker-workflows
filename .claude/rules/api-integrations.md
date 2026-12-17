# Regra: integrações com APIs

Vale para workflows, scripts e testes que chamam serviços externos (GPT Maker, HubSpot, Google Sheets, WAHA, Cloudflare).

- Fonte de verdade do GPT Maker: <https://developer.gptmaker.ai/> + `docs/project/API_CATALOG.md`. Não usar endpoint que não esteja no catálogo; se faltar, investigar com a skill `gptmaker-api-investigation` e registrar antes de usar.
- Autenticação GPT Maker: header `Authorization: Bearer <token>`, base `https://api.gptmaker.ai` (documentado).
- Todo cliente HTTP define: timeout, tratamento de 4xx (permanente, sem retry) e 5xx/timeout (transitório), registro do erro sem dados sensíveis.
- Retry com backoff exponencial **somente** em leituras e em escritas comprovadamente idempotentes.
- Paginação: percorrer `page`/`pageSize` até página vazia; nunca assumir tamanho máximo não documentado.
- Validar a resposta (campos esperados presentes, tipos) antes de usar; resposta inesperada é erro registrado, não dado.
- Escritas externas passam pela fila de aprovação (Google Sheets) e guardam chave de idempotência para não repetir o efeito.
- Adaptadores de CRM implementam o contrato canônico (`docs/project/ARCHITECTURE.md`); nada específico de um CRM vaza para as automações.
- Limites de taxa do GPT Maker não estão documentados: medir, registrar e respeitar o que for observado.
