# Prompts versionados do agente analista

Uma pasta por tarefa (`<tarefa>/`), um par de arquivos por versão:
- `vN.md` — instrução da tarefa (vai no prompt, antes da conversa).
- `vN.schema.json` — schema JSON da resposta (subconjunto validado por `workflows/core/src/analyst.js`:
  `type`, `required`, `properties`, `additionalProperties: false`, `items`, `enum`, `minimum`, `maximum`, `maxLength`, `maxItems`).

Regras comuns (todas as tarefas):
- Resposta só em JSON, com `confidence` (0–1) e `evidence` (lista de `{message_id, quote}`).
- `message_id` é o identificador curto da mensagem na transcrição (`m1`, `m2`…); `quote` é trecho **literal** da mensagem.
- Evidência inexistente invalida a resposta (no nível raiz) ou descarta o item (em listas).
- `x-context` no schema: campos de `config.rules.<tarefa>` que vão no prompt, em DADOS DO CLIENTE (até 8.000 caracteres). O que não estiver ali não chega ao modelo. `record` (o que o banco já sabe: registro comercial da oportunidade; em `unresolved`, os atendimentos da pessoa nos 7 dias anteriores; em `voc`, as categorias aprovadas e sugeridas) e `today` (data de hoje no fuso do Brasil) são reservados.
- `x-evidence-role` no schema: só mensagens desse papel valem como evidência; as outras são ignoradas.
- Cada mensagem da transcrição leva `date` (dia no fuso do Brasil).
- Versão nova = arquivo novo; nunca editar uma versão já usada em produção (`analyst_runs.prompt_version` aponta para ela).

O `build.py` junta todos os prompts no registro embutido nos workflows (`@@prompts@@`).

| Tarefa | Uso |
|---|---|
| `intent` | Automação 1: nota, etapa e sinais de intenção de compra. Usar a v2 |
| `crm_extract` | Automação 16: produto, necessidade, orçamento, prazo, objeções e compromissos. Usar a v1 |
| `recovery_draft` | Automação 2: decide se retoma, espera ou para, e escreve a mensagem. Usar a v1. O texto ainda passa pelas regras fixas de `vendedor/src/recovery.js` |
| `unresolved` | Automação 4: diz se o atendimento terminou sem solução, o que ficou pendente, a gravidade, a insatisfação e se o assunto se repetiu. Usar a v1. Os outros sinais e a abertura do caso são regra fixa em `atendente/src/unresolved.js` |
| `voc` | Automação 7: separa o que o cliente disse em assunto e tipo, reaproveitando as categorias que a empresa já acompanha. Usar a v1. O que vira menção e o que aparece no relatório é regra fixa em `estrategico/src/voc.js` |
| `churn` | Automação 21: lê os 30 dias da conversa e aponta o que o cliente disse sobre sair, concorrente, cobrança e irritação, se já é cliente e como estava antes. Usar a v1. Quanto pesa cada sinal, o risco e o caso são regra fixa em `estrategico/src/churn.js` |
| `agent_audit` | Automação 24: lê os textos de um agente (não uma conversa) e aponta contradições, conflitos, lacunas, repetições e regras vagas. Usar a v1. O que se vê direto nos campos é regra fixa em `treinador/src/auditor.js` |
| `knowledge_cluster` | Automação 9: junta perguntas que a mesma informação responderia, reaproveitando os grupos que o agente já tem (`record.groups`). Cada item é uma pergunta, não uma conversa. Usar a v1 |
| `knowledge_draft` | Automação 9: diz por que o agente não soube responder e, se faltar informação, escreve o treinamento só com fatos das páginas públicas citadas. A evidência vale só de textos (`x-evidence-role: system`), nunca da pergunta do cliente. Usar a v2: deixa claro que a página pública não é texto do agente e que resposta parcial não baixa a confiança (16 de 16 casos; a v1 acertou 10 dos 13 comuns) |
| `teste_infra` | Só testes da infraestrutura do analista (não é automação de negócio; nunca configurada para clientes) |
