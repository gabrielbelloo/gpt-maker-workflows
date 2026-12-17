# Regra: engenharia de software

Vale para todo o repositório.

## Antes de mudar algo
1. Confirmar que a mudança serve a uma das 13 automações ou a um componente compartilhado delas (whitelist em `AGENTS.md`).
2. Verificar estado atual: `git status`, arquivos existentes, workflows já exportados, migrações aplicadas.
3. Identificar dependências e quem consome o que será alterado.
4. Confirmar que a fase atual autoriza esse trabalho (`docs/project/PROJECT_STATUS.md`).

## Princípios
- Simplicidade primeiro: sem Redis, filas, workers ou serviços novos sem justificativa registrada em `DECISION_LOG.md`.
- Determinístico antes de IA: regras, joins e cálculos não vão para o modelo.
- Idempotência em toda ingestão e todo efeito externo; usar identificadores nativos (`messageId`, `interactionId`, `chatId`) e chaves únicas no banco.
- Eventos podem chegar duplicados, fora de ordem ou incompletos: projetar para isso.
- Multi-cliente: toda consulta filtra por `workspace_id`; configurações de negócio vêm da tabela de configuração do cliente.
- Erros nunca são engolidos: registrar, classificar (transitório × permanente) e tornar reprocessável.
- Sem dependências desnecessárias.

## Classificação do conhecimento
Em documentação, código e respostas, marcar afirmações sobre serviços externos como: **documentado** (com link), **confirmado por teste** (com evidência), **hipótese**, **dependência externa** ou **limitação**.

## Saídas de IA
- Schema JSON definido e validado antes do uso.
- Campos `confidence` (0–1) e `evidence` (IDs/trechos de mensagens).
- Sem evidência → valor nulo. A IA nunca inventa dados nem executa ação externa por conta própria.
- Saída inválida: uma nova tentativa; persistindo, registrar falha e seguir sem efeito.
