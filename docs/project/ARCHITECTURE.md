# Arquitetura

Status: **decisões de base confirmadas; desenho detalhado PENDENTE DE INVESTIGAÇÃO** (Fase 1).
Este documento registra apenas o que foi decidido. Componentes, workflows e contratos internos serão definidos após a investigação.

## Visão geral (decidida)

```text
GPT Maker (webhooks por agente) ──► Cloudflare Tunnel ──► n8n local (stack n8n-waha-local)
                                                         │
                         ┌───────────────────────────────┤
                         ▼                               ▼
               Ingestão CORE (valida segredo,     Lotes agendados (diário/semanal)
               payload, idempotência, persiste)   + importação inicial ~90 dias via API
                         │                               │
                         └──────────► PostgreSQL gptm_intel ◄──────────┘
                                          │
                     Analistas IA (agentes GPT Maker via /conversation)
                                          │
              Saídas: Google Sheets (filas, aprovações, relatórios)
                      WhatsApp (canal GPT Maker `GPTM | ALERTAS` ou WAHA)
                      Adaptadores de CRM (HubSpot sandbox na homologação)
                      Escritas no GPT Maker (só após aprovação)
```

## Decisões de base

| Tema | Decisão | Origem |
|---|---|---|
| Orquestração | n8n em Docker (`n8n-waha-local`), versão a fixar | Grill R1-Q2, R2-Q3 |
| Persistência | PostgreSQL, banco `gptm_intel`, usuário próprio | R1-Q3, R2-Q4 |
| Redis/filas | Só se o volume justificar (a medir) | R1-Q3 |
| Entrada de eventos | Webhooks do GPT Maker via Cloudflare Tunnel, segredo na URL | R2-Q5, R2-Q6 |
| Recebimento × análise | Separados: ingestão rápida, análises em workflows próprios | Prompt mestre 9.4 |
| Multi-cliente | Cliente = workspace; configuração por cliente; `workspace_id` em todo dado | R3-Q2 |
| IA | Agentes analistas no GPT Maker (`/v2/agent/{id}/conversation`), `contextId` novo por chamada, validação de JSON | R2-Q1 |
| CRM | Registro canônico no Postgres + adaptadores; HubSpot sandbox | R3-Q4 |
| Saídas humanas | Google Sheets + WhatsApp | R1-Q7, R3-Q5 |
| Aprovação | Coluna `status` na planilha lida pelo n8n | R2-Q8 |
| Ritmo | Evento: 1, 15, 16, 4 · Diário: 2, 7, 8, 14, 18, 21 · Semanal: 9, 10, 24 | R3-Q13 |

## Contrato canônico de CRM — PENDENTE DE INVESTIGAÇÃO
Entidades decididas: contato, oportunidade, atividade, campo customizado. Operações e mapeamento serão definidos na Fase 1.

## Pontos em aberto
- ~~Viabilidade do GPT Maker como provedor de IA (PoC)~~ — confirmada em 2026-12-18 (D-030).
- Formato real dos webhooks, deduplicação e ordem de entrega.
- Hospedagem de produção (decidir antes da Fase 9).
- Necessidade de Redis/filas (depende do volume).
