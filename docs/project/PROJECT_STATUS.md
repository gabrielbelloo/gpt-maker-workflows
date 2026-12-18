# Status do projeto

Última atualização: 2026-12-18

## Fase atual
**Etapa 7 / Fase 1 — Aguardando aprovação.**
Investigação e planejamento concluídos: [PHASE1_REPORT.md](PHASE1_REPORT.md). Nenhuma implementação antes da aprovação expressa.

## Etapas da primeira execução

| Etapa | Estado |
|---|---|
| 1. Instalar Grill Me | Concluído |
| 2. Entrevista | Concluído |
| 3. Confirmação do entendimento | Concluído (2026-12-16) |
| 4. Arquivos de contexto | Concluído — carregamento de `CLAUDE.md`, `AGENTS.md`, regras, skills e subagentes confirmado na sessão de 2026-12-17 |
| 5. Investigação do ambiente | Concluído (pendentes: amostras de webhook e dados reais, dependentes de autorização e token) |
| 6. Planejamento | Concluído (2026-12-18) |
| 7. Aprovação do plano | Aguardando aprovação |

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
| Canal `GPTM \| ALERTAS` | Recriado em 2026-12-18 (D-035), sem agente; aguarda conexão do número pelo painel | DECISION_LOG |
| Widget do site | Desvinculado do agente analista (D-032) | API_CATALOG |
| Amostras de webhooks | Não iniciado — depende de túnel + autorização | WEBHOOK_CATALOG |
| Cloudflare Tunnel | Não iniciado — `cloudflared` ausente | — |

## Automações
Todas as 13: **Não iniciado** (nenhuma implementação autorizada antes da aprovação do plano).

## Pendências do usuário
- Conectar o número dedicado ao canal `GPTM | ALERTAS` (QR code no painel do GPT Maker).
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
Usuário revisa [PHASE1_REPORT.md](PHASE1_REPORT.md), decide a espera de ociosidade (onde roda o analista já foi decidido: D-039), e autoriza (ou não) a Fase 2. Com a aprovação, o primeiro incremento é 2.1 (migrações base e backup do `gptm_intel`).
