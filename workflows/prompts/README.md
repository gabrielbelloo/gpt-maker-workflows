# Prompts versionados do agente analista

Uma pasta por tarefa (`<tarefa>/`), um par de arquivos por versão:
- `vN.md` — instrução da tarefa (vai no prompt, antes da conversa).
- `vN.schema.json` — schema JSON da resposta (subconjunto validado por `workflows/core/src/analyst.js`:
  `type`, `required`, `properties`, `additionalProperties: false`, `items`, `enum`, `minimum`, `maximum`, `maxLength`, `maxItems`).

Regras comuns (todas as tarefas):
- Resposta só em JSON, com `confidence` (0–1) e `evidence` (lista de `{message_id, quote}`).
- `message_id` é o identificador curto da mensagem na transcrição (`m1`, `m2`…); `quote` é trecho **literal** da mensagem.
- Evidência inexistente invalida a resposta (no nível raiz) ou descarta o item (em listas).
- Versão nova = arquivo novo; nunca editar uma versão já usada em produção (`analyst_runs.prompt_version` aponta para ela).

O `build.py` junta todos os prompts no registro embutido nos workflows (`@@prompts@@`).

| Tarefa | Uso |
|---|---|
| `teste_infra` | Só testes da infraestrutura do analista (não é automação de negócio; nunca configurada para clientes) |
