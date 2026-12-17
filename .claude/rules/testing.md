---
paths:
  - "tests/**"
  - "workflows/**"
---

# Regra: testes e homologação

- Toda automação tem testes próprios antes de ser marcada além de "Em desenvolvimento".
- Declarar o tipo de cada teste: **mock**, **fixture**, **integração real (leitura)**, **homologação**.
- Cenários mínimos: caminho feliz, dados incompletos/nulos, evento duplicado, evento fora de ordem, reprocessamento, isolamento entre workspaces.
- Fixtures em `tests/fixtures/`, com dados fictícios ou anonimizados.
- Registrar cada execução em `docs/project/TEST_STRATEGY.md` (seção de evidências) ou em `tests/reports/`: critério, dados, esperado, obtido, evidência, problemas, correções.
- Testes no GPT Maker real que criam chats (laboratório, analistas) usam `contextId` com prefixo `gptm-lab-` ou `gptm-analyst-` e precisam de autorização.
- Critério de produção: testes próprios + ≥80% de concordância com ~50 casos rotulados pelo usuário (exceto automação 14) + 2 semanas em modo sombra + aprovação expressa.
- Um workflow executado uma vez não é uma automação concluída.
