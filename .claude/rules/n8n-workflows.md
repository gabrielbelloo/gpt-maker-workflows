---
paths:
  - "workflows/**"
---

# Regra: workflows n8n

- Nome: `GPTM | MODULO | AUTOMACAO | FUNCAO` (sem acentos, maiúsculas). Componentes compartilhados: módulo `CORE`.
- Um workflow, uma responsabilidade. Lógica reutilizada vai para subworkflow (`Execute Workflow`) do módulo `CORE`.
- Recebimento de evento separado da análise: o workflow de webhook valida, persiste e responde rápido; análises rodam em outro workflow.
- Nodes com nomes descritivos em português; sem `Code` node quando um node nativo resolve.
- Todo workflow tem caminho de erro (Error Trigger ou tratamento no próprio fluxo) que registra a falha no banco.
- Nodes HTTP: timeout definido; retry só em operações idempotentes (leituras); sem retry automático em escritas externas.
- Operações GPT Maker: preferir o node verificado `@gptmaker/n8n-nodes-gptmaker`; usar HTTP Request apenas quando a operação não existir nele, com a credencial do n8n (nunca token fixo).
- Exportar o JSON para `workflows/<modulo>/` após cada mudança, sem credenciais e com `active: false` no arquivo versionado.
- Workflows nunca são ativados sem autorização expressa do usuário.
- Documentar cada workflow (gatilho, entradas, saídas, efeitos externos, idempotência) no `README.md` da pasta do módulo.
