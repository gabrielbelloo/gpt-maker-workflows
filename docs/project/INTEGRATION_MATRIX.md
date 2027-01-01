# Matriz de integrações

Estado em 2026-12-18. "Confirmado" só após teste registrado.

## Serviços

| Serviço | Papel | Estado | Dependência |
|---|---|---|---|
| GPT Maker API v2 | Dados, IA (analistas), escritas aprovadas | Leituras confirmadas (13 endpoints); workspace TRIAL com saldo finito | Definição do workspace piloto |
| GPT Maker webhooks | Entrada de eventos | Documentado parcialmente | Túnel + autorização para configurar |
| n8n (`n8n-waha-local`) | Orquestração | No ar em 127.0.0.1:5678; n8n 3.6.6 fixado | — |
| Node `@gptmaker/n8n-nodes-gptmaker` | Operações GPT Maker no n8n | Instalado 1.0.5, 42 operações confirmadas; faltam start-conversation e mensagens do atendimento | Credencial com o token |
| PostgreSQL (`gptm_intel`) | Persistência | Criado e testado (PG 18.3, 127.0.0.1:5434) | — |
| Cloudflare Tunnel | URL pública | A configurar | Domínio (opcional) |
| Google Sheets | Filas, aprovações, relatórios | Ativo desde 2026-12-30 (D-070, D-071) | — |
| WhatsApp via canal GPT Maker | Alertas internos | Criado (`GPTM \| ALERTAS`), desconectado | Número dedicado; autorização |
| WAHA | Alternativa de alertas | No ar (2026.9.2), protegido; credencial n8n atualizada; sessão WhatsApp desconectada | QR code do usuário, se for usado |
| HubSpot (gratuito) | Adaptador de referência de CRM | Não criado | Conta do usuário |
| Stripe | Assinaturas (churn/conversão) | Sem acesso — fora da v1 | Acesso futuro |
| Plataformas de anúncio | Origem (8) | Não informadas — fora da v1 | Informação do usuário |

## Automação × fontes

| Nº | Webhooks | API GPT Maker | Analista IA | Sheets | WhatsApp | CRM |
|---|---|---|---|---|---|---|
| 1 | onNewMessage | mensagens | sim | sim | sim | registro canônico |
| 2 | — | chats, mensagens, send-message | sim | sim (aprovação) | — | registro canônico |
| 15 | onNewMessage, onFirstInteraction | chats | só casos ambíguos | sim (revisão) | — | registro canônico |
| 16 | onNewMessage | mensagens | sim | sim (sugestões) | — | canônico + adaptador |
| 4 | onFinishInteraction, onTransfer | atendimentos, mensagens | sim | sim | sim | — |
| 7 | onNewMessage | chats, mensagens | sim | sim | — | — |
| 8 | onNewMessage | chats | não | sim | — | status ganho/perdido (aba "Oportunidades") |
| 14 | — | créditos | não | sim | sim (anomalia) | — |
| 18 | atendimento (início, transferência, humano, fim) | atendimentos | não | sim | sim | — |
| 21 | onNewMessage, onFinishInteraction | mensagens | sim | sim | sim | — |
| 9 | onLackKnowLedge | agente, settings, intenções, treinamentos, idle-actions (`GET`); POST treinamento, com aprovação | sim (2 tarefas) | sim (aprovação e status) | — | páginas públicas cadastradas (`GET`) |
| 10 | — | conversa, treinamentos | sim (avaliação) | sim | — | — |
| 24 | — | agente, settings, intenções, treinamentos, idle-actions (só `GET`) | sim | sim | — | status da recomendação (aba "Auditoria de agentes") |
