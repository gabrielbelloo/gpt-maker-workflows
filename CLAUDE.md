@AGENTS.md

# Instruções específicas do Claude Code

As instruções compartilhadas estão em `AGENTS.md` (importado acima). Este arquivo só acrescenta o que é próprio do Claude Code.

## Recursos do projeto

- **Regras** em `.claude/rules/`: segurança e engenharia valem sempre; as demais carregam quando você trabalha nos caminhos correspondentes (`workflows/`, `db/`, `tests/`, `docs/`).
- **Skills do projeto** em `.claude/skills/`:
  - `gptmaker-api-investigation` — investigar endpoints, autenticação e limitações da API do GPT Maker.
  - `webhook-contract-validation` — analisar payloads reais e documentar contratos de webhook.
  - `n8n-workflow-engineering` — construir, exportar e documentar workflows n8n.
  - `integration-testing` — testar API, webhooks e fluxos completos com evidências.
  - `ai-quality-assurance` — avaliar saídas de IA, rótulos e regressões.
  - `technical-review` — checklist de revisão antes de commit/merge.
  - `grill-me` / `grilling` — entrevista de decisões (terceiros, ver `.claude/skills/VENDORED.md`). Use antes de qualquer decisão de negócio nova ou ambígua.
- **Subagentes** em `.claude/agents/`:
  - `gptmaker-docs-researcher` — somente leitura; pesquisa documentação oficial (GPT Maker, n8n, Claude Code) e devolve fatos com fonte.
  - `workflow-reviewer` — somente leitura; revisa exportações de workflow n8n contra as regras do projeto.

## Comportamento esperado do Claude Code

- Responder ao usuário em português.
- Fatos do ambiente são responsabilidade do agente: investigue (arquivos, Docker, API em modo leitura, documentação) antes de perguntar. Decisões de negócio são do usuário: pergunte.
- Pesquisas amplas de documentação: delegue ao subagente `gptmaker-docs-researcher` para não poluir o contexto.
- Leitura da API do GPT Maker: apenas `GET`, com o token de `.env` (`GPTMAKER_API_TOKEN`). Nunca imprimir o token; nunca colá-lo em comandos visíveis — leia-o do arquivo dentro do script.
- Qualquer `POST`/`PUT`/`DELETE` no GPT Maker, n8n de produção, WAHA ou HubSpot: pedir autorização explícita antes, citando o endpoint e o efeito.
- Stack local `n8n-waha-local` fica em outro repositório (`../n8n-waha-local`). Alterações lá: branch própria, sem mexer em volumes.
- Ao fim de cada tarefa, atualizar `docs/project/PROJECT_STATUS.md` e `docs/project/CHANGELOG.md`.
