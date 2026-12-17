---
name: webhook-contract-validation
description: Analisar payloads reais de webhooks do GPT Maker, validar campos, tratar ausentes/nulos e documentar o contrato no WEBHOOK_CATALOG. Use ao configurar ou alterar a ingestão de qualquer evento, ou quando chegar um payload com formato diferente do esperado.
---

# Validação de contratos de webhook

O GPT Maker documenta os eventos (`onNewMessage`, `onLackKnowLedge`, `onTransfer`, `onFirstInteraction`, `onStartInteraction`, `onFinishInteraction`, …) mas **não** documenta payload, assinatura, retry nem ordem de entrega. O contrato precisa ser construído a partir de amostras reais.

## Procedimento

1. **Comece pelo catálogo**: `docs/project/WEBHOOK_CATALOG.md` lista os campos de referência informados pelo usuário e o status de cada evento.
2. **Capture amostras reais** (requer autorização para configurar o webhook do agente):
   - Workflow de captura no n8n local (`GPTM | CORE | CAPTURA DE WEBHOOK | AMOSTRAS`) que só grava o corpo e os headers recebidos.
   - Pelo menos 5 amostras por evento, cobrindo canais diferentes quando houver.
3. **Anonimize** e salve em `tests/fixtures/webhooks/<evento>/NNN.json`.
4. **Compare** com a referência: campos presentes, ausentes, nulos, vazios, tipos, formato de datas (fuso), formato de telefone, IDs.
5. **Defina o contrato**: campos obrigatórios para processar, opcionais, chave de idempotência, como correlacionar (`contextId`, `interactionId`, `agentId`/`assistantId`, `workspaceId`).
6. **Teste o validador** do workflow de ingestão contra todas as amostras + casos sintéticos (campo faltando, nulo, duplicado, fora de ordem).
7. **Registre** no `WEBHOOK_CATALOG.md` (status "confirmado por amostra", data, quantidade de amostras) e no `CHANGELOG.md`.

## Perguntas que todo contrato responde
- Qual campo identifica o evento de forma única? Se não houver, qual combinação é usada para deduplicar?
- Como o evento se liga a workspace, agente, chat/contexto e atendimento?
- O que fazer quando um campo de correlação vier ausente (aguardar, buscar na API, descartar com registro)?
- O evento pode chegar antes do evento que logicamente o precede? Como reordenar ou tolerar?
- Quais campos contêm dados pessoais e precisam de mascaramento em log?

## Cuidados
- Nunca assumir que um campo ausente pode ser recuperado pela API sem confirmar.
- Payloads sem o segredo da URL são rejeitados e registrados.
- `assistantId` × `agentId` e `contextId` × `chatId`: tratar como hipóteses até confirmação por amostra + API.
