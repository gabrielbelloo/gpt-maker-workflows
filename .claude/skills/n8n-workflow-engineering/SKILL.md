---
name: n8n-workflow-engineering
description: Padrões para construir, organizar, validar, exportar e documentar workflows n8n deste projeto. Use ao criar ou modificar qualquer workflow GPTM no n8n local.
---

# Engenharia de workflows n8n

Regras obrigatórias: `.claude/rules/n8n-workflows.md`. Este procedimento descreve como aplicá-las.

## Antes de construir
1. Confirme a automação (nº) e a fase autorizada em `docs/project/PROJECT_STATUS.md`.
2. Verifique se já existe workflow ou subworkflow `CORE` que faça parte do trabalho.
3. Confirme versão do n8n e do node `@gptmaker/n8n-nodes-gptmaker` instalados (ver `docs/project/RUNBOOK.md`). Não use recurso do catálogo público sem confirmar que existe na versão instalada.
4. Escreva em 5–10 linhas: gatilho, entradas, saídas, efeitos externos, chave de idempotência, tratamento de erro.

## Construção
- Gatilho → validação de entrada → lógica → persistência → saída. Cada bloco com nodes nomeados.
- Configurações do cliente (limites, canais, regras) vêm do banco, nunca fixas em nodes.
- Chamadas à IA (agente analista GPT Maker): via subworkflow `CORE` único, que monta o prompt, chama, valida o JSON e registra custo/latência.
- Efeitos externos só após registro na fila de aprovação e checagem de idempotência.
- Caminho de erro grava em tabela de falhas com contexto suficiente para reprocessar.

## Validação
- Executar com fixtures de `tests/fixtures/` (caminho feliz, incompleto, duplicado, fora de ordem).
- Conferir no banco que reprocessar o mesmo evento não duplica nada.
- Rodar o subagente `workflow-reviewer` sobre o JSON exportado.

## Exportação e versionamento
- Exportar via API/CLI do n8n ou pela interface para `workflows/<modulo>/<nome-em-kebab-case>.json`.
- Remover IDs de credenciais sensíveis se houver, manter `active: false`, conferir com `grep` que não há segredos.
- Atualizar `workflows/<modulo>/README.md` e `CHANGELOG.md`.
- Ativação: somente com autorização expressa do usuário.
