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
| Versões (n8n 3.6.6, PG 18.3, Redis 8.6.2, WAHA 2026.9.2) | Concluído | RUNBOOK |
| Inventário n8n (workflows, credenciais, community nodes) | Concluído | RUNBOOK |
| Banco `gptm_intel` | Concluído (login testado) | RUNBOOK |
| Node GPT Maker no n8n | Concluído — 1.0.5 instalado e carregado; 42 operações confirmadas | API_CATALOG |
| Atualização do n8n para 3.6.6 | Concluído (backup + ensaio + atualização) | RUNBOOK |
| WAHA no ar e protegido | Concluído; sessão WhatsApp desconectada | RUNBOOK |
| Leitura da conta GPT Maker | Concluído (13 endpoints GET confirmados) — fatos reabrem decisões (rodada 5 do Grill) | API_CATALOG, GRILL_DECISIONS |
| PoC do analista IA | **Concluído** — GPT Maker viável como provedor; 15 modelos em 2 rodadas (26 casos fictícios); recomendado `GPT_6_LUNA` (100%/100%, 1 crédito) | tests/reports/2026-12-18-analyst-model-benchmark.md |
| Canal `GPTM \| ALERTAS` | **Bloqueado** — o canal não existe mais na conta (2026-12-18); decidir recriar ou usar WAHA | DECISION_LOG |
| Widget do site | Desvinculado do agente analista (D-032) | API_CATALOG |
| Amostras de webhooks | Não iniciado — depende de túnel + autorização | WEBHOOK_CATALOG |
| Cloudflare Tunnel | Não iniciado — `cloudflared` ausente | — |

## Automações
Todas as 13: **Não iniciado** (nenhuma implementação autorizada antes da aprovação do plano).

## Pendências do usuário
- Canal de alertas: o `GPTM | ALERTAS` sumiu da conta; decidir entre recriá-lo ou usar o WAHA.
- Fornecer depois o token do workspace real (piloto).
- Informar plataformas de anúncio (automação 8).
- Número de WhatsApp dedicado para `GPTM | ALERTAS`; conta Google para Sheets; domínio para o túnel (se houver); conta HubSpot gratuita (fase Vendedor).

## Achados que merecem atenção
- O `POSTGRES_USER` do `.env` da stack não corresponde ao superusuário real do cluster (volume criado com outro usuário); a credencial `Postgres account` do n8n do usuário pode estar com o usuário antigo.
- O histórico do repositório `n8n-waha-local` (privado) contém as senhas antigas de Redis/Postgres em texto (commit `5d7021d`). Recomenda-se trocá-las.
- O workflow `Agente de IA de Agendamento` está **ativo** no n8n e ligado ao WAHA (sessão hoje desconectada).
- Os dois workflows `AI SDR whatsapp` (inativos) usam AI Agent v1.6; o n8n 3.0 removeu o AI Agent v1 — revisar antes de reativá-los.
- Backups de 2026-12-17 em `..\n8n-waha-local-backups\` contêm segredos (chave de criptografia do n8n).

## Próximo passo
Seguir para o diagnóstico e o plano da Fase 1 (etapa 6). Pendências do usuário: decidir o canal de alertas (o `GPTM | ALERTAS` não existe mais), fornecer depois o token do workspace real.
