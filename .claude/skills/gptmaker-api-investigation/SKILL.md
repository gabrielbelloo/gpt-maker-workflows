---
name: gptmaker-api-investigation
description: Investigar endpoints, autenticação, parâmetros, respostas e limitações da API do GPT Maker (v2) e registrar o resultado no API_CATALOG. Use antes de usar qualquer endpoint do GPT Maker pela primeira vez ou quando o comportamento observado divergir do documentado.
---

# Investigação da API do GPT Maker

Objetivo: transformar cada endpoint necessário em uma entrada confiável de `docs/project/API_CATALOG.md`, separando o documentado do confirmado por teste.

## Procedimento

1. **Verifique o catálogo** em `docs/project/API_CATALOG.md`. Se o endpoint já estiver "confirmado por teste" e a pergunta for respondida, pare.
2. **Documentação oficial**: delegue ao subagente `gptmaker-docs-researcher` a leitura de <https://developer.gptmaker.ai/llms.txt> e da página do endpoint. Peça: método, caminho, parâmetros (path/query/body), schema de resposta, erros, observações — com citações.
3. **Node oficial n8n** (`@gptmaker/n8n-nodes-gptmaker`): verifique se a operação existe no node e na versão instalada no n8n local. Preferir o node quando existir.
4. **Teste de leitura** (somente `GET`, permitido sem autorização):
   - Token em `.env` (`GPTMAKER_API_TOKEN`). Leia-o dentro do script; nunca o imprima.
   - Salve a resposta bruta anonimizada em `tests/fixtures/gptmaker/<recurso>-<operacao>.json` (mascarar telefones, e-mails, nomes).
   - Anote: campos presentes, campos nulos, tipos reais, paginação observada, tempo de resposta, códigos de erro.
5. **Escritas** (`POST`/`PUT`/`DELETE`): não execute. Prepare a requisição exata, explique o efeito e peça autorização ao usuário. Após autorização, execute uma única vez em recurso de teste e registre.
6. **Registre** no `API_CATALOG.md` usando o modelo abaixo e atualize `CHANGELOG.md`.

## Modelo de entrada

```markdown
### <Recurso> — <Operação>
- Método e caminho: `GET /v2/...`
- Status: documentado | confirmado por teste (AAAA-MM-DD) | divergente
- Fonte: <link da página>
- Parâmetros: ...
- Resposta: campos principais e tipos (observados × documentados)
- Paginação/limites: ...
- Erros observados: ...
- Uso nas automações: nº ...
- Observações e limitações: ...
```

## Cuidados
- Não inventar campos ou endpoints; o que não foi encontrado fica `PENDENTE DE INVESTIGAÇÃO`.
- Diferenças entre documentação e resposta real são registradas como "divergente", com evidência.
- Chamadas ao endpoint de conversa criam chats: só com `contextId` prefixado (`gptm-lab-`/`gptm-analyst-`) e com autorização.
