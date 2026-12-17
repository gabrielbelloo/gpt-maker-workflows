---
name: integration-testing
description: Planejar e executar testes de API, webhooks, integrações e fluxos ponta a ponta das automações GPTM, registrando evidências. Use antes de mover qualquer automação para "Em testes", "Em homologação" ou "Concluído".
---

# Testes de integração

Regras obrigatórias: `.claude/rules/testing.md`.

## 1. Planejar
Para a automação alvo, liste em `docs/project/TEST_STRATEGY.md`:
- Critérios de aceite (seção 12.1 do escopo, aprofundados no Grill).
- Cenários: feliz, incompleto/nulo, duplicado, fora de ordem, reprocessamento, isolamento entre workspaces, falha da API externa, saída de IA inválida.
- Tipo de cada cenário: mock, fixture, integração real (leitura), homologação.

## 2. Preparar
- Banco local limpo ou schema de teste.
- Fixtures anonimizadas em `tests/fixtures/`.
- Para cenários com escrita externa: recurso de teste (agente/canal/HubSpot sandbox) e autorização registrada.

## 3. Executar
- Disparar o workflow com cada fixture (webhook de teste do n8n ou execução manual).
- Para duplicidade: enviar o mesmo evento 2–3 vezes, inclusive em paralelo.
- Para ordem: enviar eventos do mesmo atendimento em ordem trocada.
- Coletar: execução n8n (ID), linhas gravadas, mensagens/planilhas geradas, logs de erro.

## 4. Registrar evidências
Para cada cenário: data, tipo, dados usados, esperado, obtido, evidência (ID de execução, consulta SQL e resultado), problemas, correções. Salvar em `tests/reports/AAAA-MM-DD-automacao-NN.md` e resumir no `TEST_STRATEGY.md`.

## 5. Concluir
- Algum cenário falhou → status "Em desenvolvimento" com o problema registrado.
- Todos passaram → "Em testes" concluído; seguir para homologação (rótulos ≥80% + 2 semanas em modo sombra + aprovação).
- Atualizar `PROJECT_STATUS.md` e `CHANGELOG.md`.
