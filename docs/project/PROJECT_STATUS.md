# Status do projeto

Última atualização: 2026-12-17

## Fase atual
**Etapa 5 / Fase 1 — Investigação do ambiente: Em investigação.**
Parte local concluída; parte GPT Maker **bloqueada** até o token ser preenchido em `.env`.

## Etapas da primeira execução

| Etapa | Estado |
|---|---|
| 1. Instalar Grill Me | Concluído |
| 2. Entrevista | Concluído |
| 3. Confirmação do entendimento | Concluído (2026-12-16) |
| 4. Arquivos de contexto | Concluído — carregamento de `CLAUDE.md`, `AGENTS.md`, regras, skills e subagentes confirmado na sessão de 2026-12-17 |
| 5. Investigação do ambiente | Em investigação |
| 6. Planejamento | Não iniciado |
| 7. Aprovação do plano | Não iniciado |

## Investigação — progresso

| Item | Estado | Onde |
|---|---|---|
| Stack local ajustada e no ar (Postgres, n8n) | Concluído | RUNBOOK |
| Versões (n8n 2.18.4, PG 18.3, Redis 8.6.2) | Concluído | RUNBOOK |
| Inventário n8n (workflows, credenciais, community nodes) | Concluído | RUNBOOK |
| Banco `gptm_intel` | Concluído (login testado) | RUNBOOK |
| Node GPT Maker no n8n | Bloqueado — não instalado; aguarda autorização | DECISION_LOG |
| Versão alvo do n8n | Aguardando aprovação (2.18.4 → 3.6.6?) | DECISION_LOG |
| Leitura da conta GPT Maker | Bloqueado — token vazio | — |
| PoC do analista IA | Bloqueado — depende do token | — |
| Amostras de webhooks | Não iniciado — depende de túnel + autorização | WEBHOOK_CATALOG |
| Cloudflare Tunnel | Não iniciado — `cloudflared` ausente | — |

## Automações
Todas as 13: **Não iniciado** (nenhuma implementação autorizada antes da aprovação do plano).

## Pendências do usuário
- Preencher `GPTMAKER_API_TOKEN` no `.env` (o arquivo já existe, com as credenciais do banco).
- Decidir: upgrade do n8n, instalação do node GPT Maker, subir o WAHA, push/merge do branch da stack.
- Informar plataformas de anúncio (automação 8).
- Número de WhatsApp dedicado para `GPTM | ALERTAS`; conta Google para Sheets; domínio para o túnel (se houver); conta HubSpot gratuita (fase Vendedor).

## Achados que merecem atenção
- O `POSTGRES_USER` do `.env` da stack não corresponde ao superusuário real do cluster (volume criado com outro usuário); a credencial `Postgres account` do n8n do usuário pode estar com o usuário antigo.
- O histórico do repositório `n8n-waha-local` (privado) contém as senhas antigas de Redis/Postgres em texto (commit `5d7021d`). Recomenda-se trocá-las.
- O workflow `Agente de IA de Agendamento` está **ativo** no n8n e ligado ao WAHA.

## Próximo passo
Com o token: ler a conta GPT Maker (agentes, canais, webhooks, créditos, chats), executar a PoC do analista e seguir para diagnóstico e plano.
