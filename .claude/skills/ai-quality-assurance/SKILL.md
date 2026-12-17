---
name: ai-quality-assurance
description: Avaliar saídas de IA das automações GPTM (classificações, extrações, recomendações), montar conjuntos rotulados, medir concordância e detectar regressões. Use ao criar ou alterar um prompt/agente analista e antes da homologação de automações que usam IA.
---

# Garantia de qualidade de IA

Aplica-se às automações que usam IA: 1, 2, 4, 7, 9, 10, 15 (só casos ambíguos), 16, 21, 24.

## Componentes
- **Schema de saída**: JSON com campos de negócio + `confidence` (0–1) + `evidence` (IDs de mensagem e trechos curtos). Validado antes do uso.
- **Conjunto rotulado**: ~50 casos por automação, rotulados pelo usuário, em `tests/eval/<automacao>/labels.jsonl` (dados anonimizados). Cada caso: entrada (referência à conversa), rótulo esperado, observações.
- **Versão do analista**: identificador do agente analista, modelo (`prefferModel`), versão do comportamento/prompt e data — registrado junto de cada execução.

## Avaliação
1. Rodar o analista sobre todo o conjunto rotulado.
2. Checagens determinísticas: JSON válido, campos obrigatórios, evidência aponta para mensagem existente, nenhum valor sem evidência.
3. Métricas: concordância com o rótulo (meta ≥80%), precisão nos casos positivos, taxa de JSON inválido, taxa de "sem evidência", latência e créditos por chamada.
4. Revisar manualmente todos os erros: classificar como erro do modelo, rótulo ambíguo ou falta de contexto.
5. Registrar o resultado em `tests/reports/` e o resumo no `TEST_STRATEGY.md`.

## Regressão
- Toda mudança de prompt, comportamento, modelo ou treinamento do analista exige nova rodada completa.
- Comparar com a rodada anterior caso a caso; qualquer caso que passou e passou a falhar é regressão a explicar.
- Não promover versão com concordância menor que a anterior sem aprovação do usuário.

## Cuidados
- Conversas do analista e do laboratório usam `contextId` prefixado e são excluídas das análises de negócio.
- Nunca usar casos do conjunto rotulado como exemplos dentro do prompt (contaminação).
- Falsos positivos marcados pelo usuário nas planilhas alimentam novos casos rotulados.
