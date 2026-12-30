# Automação 2 — Recuperador inteligente de oportunidades

Data: 2026-12-30. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google e API do GPT Maker falsos. Dados e produtos fictícios. **Nada ativado, nenhuma mensagem enviada, nenhuma chamada ao Google, ao GPT Maker ou à IA.**

| Critério | Teste | Resultado |
|---|---|---|
| Só entra oportunidade aberta, nota ≥ 50, 3 a 30 dias parada, com a nota já atualizada pela última mensagem | banco, n8n | Passou |
| Se a empresa escreveu ao cliente nos últimos 3 dias, não entra | banco | Passou |
| Até 10 por dia, uma conversa por pessoa, maior nota primeiro | banco | Passou |
| Terceira tentativa bloqueada; 7 dias entre tentativas; cancelada não conta | banco (26 históricos diferentes) | Passou |
| Pedido de não contato para tudo, mesmo que a IA diga para enviar, e vale para todas as conversas da pessoa | unitário, banco, n8n | Passou |
| Falas comuns de venda ("me tira uma dúvida", "para de cobrar caro") não são pedido de não contato | unitário (18 pedidos e 16 falas comuns) | Passou |
| Rascunho com número, link, promoção ou campo a preencher que não está na conversa é recusado | unitário, banco | Passou |
| Modo sombra, `send_enabled` desligado ou canal oficial: nenhum pedido de envio é criado | unitário, banco, n8n | Passou |
| O pedido nasce sem aprovador, para o chat certo, uma única vez | banco, n8n | Passou |
| Cliente respondeu antes ou depois da aprovação: cancelada, nada é enviado | banco, n8n | Passou |
| O executor relê a conversa antes de enviar; conversa fora do ar ou vazia: não envia | unitário, n8n com API falsa | Passou |
| Mensagem sem essa trava continua saindo como antes | banco, n8n com API falsa | Passou |
| Oportunidade fechada cancela o pedido; envio já começado não é mexido | banco | Passou |
| `NÃO CONTATAR` e `LIBERAR` na planilha; linha adulterada ou sem Responsável não vale | unitário, banco, n8n | Passou |
| Repetir a execução não muda nada; três seleções ao mesmo tempo escolhem uma vez | banco, n8n | Passou |
| Clientes diferentes não se misturam; cliente sem planilha não entra | banco, n8n | Passou |
| Retenção apaga rascunho e trecho depois de 12 meses e mantém o pedido de não contato | banco | Passou |
| Migração desfeita e refeita | banco | Passou |

- Unitários: 203/203 no total. Banco: `test_recovery.py` 18/18. n8n: `gptmTestRecup001` 10/10 (execução 5838) e `gptmTestConfer01`, a conferência antes do envio, 8/8 (execução 5822).
- Regressão no n8n: `gptmTestAcoes001` 8/8 (5891), `gptmTestPlanil01` 8/8 (5901), `gptmTestAnalis01` 10/10 (5934), `gptmTestRetenc01` 7/7 (5945), `gptmTestIdent01` 10/10 (5953), `gptmTestRadar001` 10/10 (5988), `gptmTestCrm00001` 10/10 (6038), `gptmTestCredit01` 8/8 (6086).
- Regressão no banco: `test_actions.py` 10/10, `test_core_base.py` 14/14, `test_retention.py` 8/8, `test_analysis.py` 9/9, `test_crm.py` 13/13, `test_radar.py` 16/16, `test_sheets.py` 7/7.
- Alterações propositais: 32 (19 na lógica e 13 nas consultas), todas detectadas. Uma só passou a ser depois de um caso novo.
- Volume: 5 mil conversas paradas com histórico; a seleção leva de 0,13 a 0,26 s.

Problemas encontrados nos testes:
- A primeira versão da seleção levava 7,6 s com 5 mil conversas; reescrita por conjuntos, leva 0,26 s.
- As primeiras regras de "não contatar" confundiam falas comuns ("me tira uma dúvida", "não me incomoda pagar") com pedido: reescritas.
- Um erro de leitura da API que viesse com mensagens não era coberto por nenhum teste: caso acrescentado.

**Ainda não verificado**
- As instruções `recovery_draft` v1 no analista real: 15 conversas fictícias prontas em `gptmTestRecRea01`, à espera de autorização.
- `send-message` real, inclusive a recusa pela janela de 24 h do WhatsApp oficial (a documentação não descreve; por isso o canal oficial nasce como abordagem manual).
- Aba "Recuperação" no Google real.
- A versão do `ACAO | EXECUTOR` ativa no n8n ainda é a anterior, sem a conferência. Precisa ser republicada antes de ativar o recuperador.
- Os ~50 casos rotulados pelo usuário e as 2 semanas em modo sombra (critério de produção).
