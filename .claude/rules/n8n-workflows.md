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
- Operações GPT Maker: chamar o subworkflow `GPTM | CORE | GPTMAKER | CLIENTE` (HTTP Request com a credencial `gptMakerApi`, D-044). Nunca token fixo; nunca outra URL além de `https://api.gptmaker.ai` com essa credencial.
- Código de Code node fica em `workflows/<modulo>/src/` com teste em `tests/workflows/`; o JSON versionado é gerado por `workflows/tools/build.py` (D-045).
- Exportar o JSON para `workflows/<modulo>/` após cada mudança, sem credenciais e com `active: false` no arquivo versionado.
- Workflows nunca são ativados sem autorização expressa do usuário.
- Documentar cada workflow (gatilho, entradas, saídas, efeitos externos, idempotência) no `README.md` da pasta do módulo.
