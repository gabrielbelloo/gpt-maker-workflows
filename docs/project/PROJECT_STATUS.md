# Status do projeto

Última atualização: 2026-12-16

## Fase atual
**Etapa 4 — Preparação dos arquivos de contexto: concluída.**
Próxima: **Etapa 5 — Investigação do ambiente** (Fase 1 do plano). Ainda sem implementação autorizada.

## Etapas da primeira execução

| Etapa | Estado |
|---|---|
| 1. Instalar Grill Me | Concluído (skills `grill-me` e `grilling`, commit `0cf239c`) |
| 2. Entrevista | Concluído (4 rodadas) |
| 3. Confirmação do entendimento | Concluído (usuário confirmou em 2026-12-16) |
| 4. Arquivos de contexto, regras, skills, subagentes, docs | Concluído |
| 5. Investigação do ambiente | Não iniciado — bloqueio parcial: falta `.env` com o token |
| 6. Planejamento | Não iniciado |
| 7. Aprovação do plano | Não iniciado |

## Automações

| Nº | Automação | Módulo | Estado |
|---|---|---|---|
| 1 | Radar de intenção de compra | Vendedor | Não iniciado |
| 2 | Recuperador inteligente de oportunidades | Vendedor | Não iniciado |
| 15 | Identidade única do cliente | Vendedor | Não iniciado |
| 16 | CRM que se atualiza sozinho | Vendedor | Não iniciado |
| 4 | Detector de problemas não resolvidos | Atendente | Não iniciado |
| 7 | Voice of Customer | Estratégico | Não iniciado |
| 8 | Inteligência de origem e conversão | Estratégico | Não iniciado |
| 14 | Controle inteligente de consumo de créditos | Estratégico | Não iniciado |
| 18 | Detector de gargalos operacionais | Estratégico | Não iniciado |
| 21 | Alerta antecipado de churn | Estratégico | Não iniciado |
| 9 | Fábrica automática de conhecimento | Treinador | Não iniciado |
| 10 | Laboratório de testes e qualidade | Treinador | Não iniciado |
| 24 | Auditor e consultor automático de agentes | Treinador | Não iniciado |

## Pendências do usuário
- Criar `.env` na raiz com `GPTMAKER_API_TOKEN=` (modelo em `.env.example`).
- Informar plataformas de anúncio usadas (automação 8).
- Número de WhatsApp dedicado para o canal `GPTM | ALERTAS`.
- Conta Google para o Google Sheets no n8n.
- Domínio para o Cloudflare Tunnel (se houver).
- Conta gratuita HubSpot para homologação (quando chegar a fase do Vendedor).

## Autorizações já concedidas (registradas no Grill)
- Leituras `GET` na API do GPT Maker com o token do projeto.
- Ajustes na stack `n8n-waha-local` (porta 5434, versão fixada após aprovação da versão, WAHA protegido) em branch daquele repositório.
- Criação do banco `gptm_intel`.
- PoC do GPT Maker como provedor de IA: 1 agente de teste + ~20 chamadas com dados fictícios.
- Git neste repositório: branch, commit, push, validação e merge pelo agente.

## Próximo passo
Iniciar a investigação (Fase 1): subir a stack local com os ajustes autorizados, confirmar versões, ler a conta GPT Maker (após `.env`), executar a PoC do analista e produzir o diagnóstico e o plano.
