# Modelo de dados

Status: **PENDENTE DE INVESTIGAÇÃO** — o schema será proposto ao fim da Fase 1, depois de confirmar payloads e respostas reais.

## Decidido
- Banco `gptm_intel` (PostgreSQL), usuário próprio, separado do banco interno do n8n.
- Toda tabela de dados de negócio tem `workspace_id NOT NULL`.
- Identificadores nativos do GPT Maker como chaves de idempotência.
- Vínculos de identidade (15) em tabela de ligação reversível.
- Histórico de alterações em dados comerciais (16): antes, depois, origem, evidência, data.
- Retenção: mensagens brutas 12 meses; agregados sem dados pessoais sem prazo.
- Nomes em inglês, `snake_case`, migrações em `db/migrations/`.

## Entidades previstas (finalidade confirmada, estrutura pendente)

| Entidade | Finalidade | Automações |
|---|---|---|
| Configuração do cliente | Regras, limites, canais, responsáveis, adaptador de CRM | todas |
| Agentes, canais | Cadastro e validação de origem dos eventos | todas |
| Contatos + vínculos de identidade | Identidade única | 15, 1, 2, 16, 21 |
| Chats/conversas e mensagens | Base de análise | 1, 2, 4, 7, 8, 16, 21 |
| Atendimentos e eventos de atendimento | Tempos, transferências, resolução | 4, 18 |
| Oportunidades + histórico | Registro comercial canônico | 1, 2, 8, 16 |
| Perguntas sem resposta e grupos | Lacunas de conhecimento | 9 |
| Casos (não resolvido, churn, gargalo) | Filas acompanhadas | 4, 18, 21 |
| Categorias e ocorrências VoC | Análise de percepção | 7 |
| Consumo de créditos | Série histórica | 14 |
| Testes de referência e execuções | Laboratório | 10 |
| Recomendações de auditoria | Auditor | 24 |
| Execuções do analista IA | Custo, latência, versão, validade | todas com IA |
| Fila de aprovação / ações externas | Idempotência e auditoria de efeitos externos | 2, 9, 16 |
| Falhas de processamento | Reprocessamento | todas |
