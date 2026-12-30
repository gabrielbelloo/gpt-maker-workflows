# Workflows VENDEDOR

Gerados por `workflows/tools/build.py` a partir de `templates/`, `src/` e `sql/`. Ativo no n8n local (autorizado): `IDENTIDADE | VINCULO`, desde 2026-12-30. Reimportar despublica; publicar de novo exige autorização.

## Automação 15 — identidade única do cliente (D-072)

### GPTM | VENDEDOR | IDENTIDADE | VINCULO (`gptmVenIdeVin01`)

| Item | Descrição |
|---|---|
| Gatilho | A cada 15 minutos e "Entrada de teste" (`only_workspace` limita a um cliente; `sheet: false` não toca na planilha) |
| Entrada | `contacts` com telefone, e-mail ou nome novo ou alterado desde a última avaliação, até 1.000 por cliente e execução. Contato que só existe em conversa sintética fica de fora |
| Vínculo automático | Telefone E.164 idêntico ou e-mail idêntico (sem diferença de maiúsculas): os contatos passam a ter o mesmo `person_id` em `identity_links` |
| Dúvida | Telefone que só muda no 9 ou no código do país, primeiro e último nomes iguais, ou coincidência exata entre duas pessoas que já reúnem vários contatos. Nunca vincula sozinha |
| Fora da dúvida | Nome de uma palavra só e nome que aparece em mais de 5 pessoas (limites técnicos da D-072) |
| Planilha | Aba "Identidade": dúvidas e vínculos automáticos, com nome, canal e final do telefone. Decisão `MESMA PESSOA` ou `PESSOAS DIFERENTES` + Responsável. A linha sai 30 dias depois da última mudança; dúvida sem resposta fica |
| Desfazer | `PESSOAS DIFERENTES` separa, inclusive um vínculo automático, e o sistema não junta os dois de novo. A decisão pode ser trocada na mesma linha |
| Recusas | Linha adulterada (restaurada, decisão limpa), sem Responsável, ou que contradiz outra decisão |
| Efeitos | Banco local e a aba "Identidade". Nada é escrito no GPT Maker; `contacts` não muda |
| Idempotência | Uma linha por contato (`identity_links`) e um par por dupla de contatos (`identity_reviews`); repetir não muda nada. Trocas de pessoa ficam em `identity_link_changes` |
| Falhas | Planilha fora do ar: os vínculos seguem, as decisões esperam a próxima leitura. Falha de um cliente não para os outros. Tudo vai para `processing_failures`, no máximo uma vez por hora |
| Estado | Ativo desde 2026-12-30 (autorizado); a aba "Identidade" é criada quando surgir o primeiro par |

Para saber a pessoa de um contato, as outras automações usam `identity_links.person_id` no momento da consulta: guardar o `person_id` em outra tabela fica errado quando um vínculo é desfeito.

### Testes
- `GPTM | VENDEDOR | TESTES | IDENTIDADE` (`gptmTestIdent01`): três clientes fictícios, planilha com o Google falso.
- `tests/workflows/identity.test.mjs`; `tests/db/test_identity.py`.

## Automação 1 — radar de intenção de compra (D-073)

### GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE (`gptmVenRadAna01`)

| Item | Descrição |
|---|---|
| Gatilho | A cada 5 minutos e "Entrada de teste" (`only_workspace` limita a um cliente) |
| Entrada | Jobs `intent` concluídos pelo `ANALISTA \| EXECUTOR` e ainda não aproveitados (`consumed_at` nulo), até 50 por execução. O analista roda 15 minutos depois da última mensagem do cliente |
| Oportunidade | Uma aberta por conversa: nota (0 a 100), etapa (`curioso`, `avaliando`, `negociando`, `pronto`, ou nula) e sinais com trecho do cliente. Sem interesse ou sem evidência, não abre |
| Nota de corte e produtos | `rules.intent.hot_score` (padrão 70) e `rules.intent.products` (textos ou `{name, description}`). Produto fora da lista aparece marcado |
| Alerta | Nota no corte ou acima, uma vez por oportunidade e etapa, se a análise tiver até 2 horas. Só grava o pedido; quem envia é o `ACAO \| EXECUTOR` |
| Planilha | Aba "Oportunidades", só com quem já chegou à nota de corte. Resultado `GANHA`, `PERDIDA` ou `ABERTA` (reabrir) + Responsável. Fechada sai depois de 30 dias; aberta sem mensagem há 90 dias também, e volta se o cliente escrever |
| Depois de fechar | O analista só lê mensagens novas dessa conversa; interesse novo abre outra oportunidade |
| Efeitos | Banco local, aba "Oportunidades" e pedidos de alerta. Nada é escrito no GPT Maker nem enviado ao cliente |
| Idempotência | Job marcado na mesma transação da gravação; análise mais velha que a gravada não vale; chave do alerta `<oportunidade>:<etapa>` |
| Falhas | Alerta recusado: tenta de novo enquanto a análise for recente. Planilha fora do ar: gravação e alertas seguem. Tudo vai para `processing_failures`, no máximo uma vez por hora |
| Estado | **Não ativado** (exige autorização) |

### Testes
- `GPTM | VENDEDOR | TESTES | RADAR` (`gptmTestRadar001`): dois clientes fictícios, Google falso; os alertas nascem `suppressed` e nada é enviado.
- `GPTM | VENDEDOR | TESTES | RADAR REAL` (`gptmTestRadRea1`): **chama o analista real do sandbox** (22 conversas fictícias, cerca de 1 crédito cada, cria chats sintéticos; exige autorização). Não grava no banco.
- `tests/workflows/radar.test.mjs`; `tests/db/test_radar.py`.

## Automação 16 — CRM que se atualiza sozinho (D-074)

### GPTM | VENDEDOR | CRM AUTOMATICO | EXTRACAO (`gptmVenCrmExt01`)

| Item | Descrição |
|---|---|
| Gatilho | A cada 5 minutos e "Entrada de teste" (`only_workspace` limita a um cliente) |
| Depende de | Automação 1: cada campo pertence à oportunidade aberta pelo radar. Sem oportunidade, o analista nem é chamado (não gasta crédito) |
| Entrada | Jobs `crm_extract` concluídos pelo `ANALISTA \| EXECUTOR` e ainda não aproveitados, só o mais novo de cada conversa, até 50 por execução |
| Campos | Produto de interesse, necessidade, orçamento, prazo, objeções e compromissos, cada um com o trecho que comprova. Só vale o que o cliente disse; em compromissos, a empresa também |
| Quem grava | IA com confiança a partir de `rules.crm_extract.min_confidence` (padrão 0,8). Abaixo disso, sugestão |
| Campo de pessoa | Nunca é trocado pela IA (conferido na lógica e no SQL). Se o cliente disser algo novo depois da edição, vira sugestão. Sugestão recusada não volta |
| Histórico | `commercial_field_changes`: antes, depois, quem mudou, mensagem e análise |
| Planilha | Aba "CRM", uma linha por campo, só de oportunidades abertas que já chegaram à nota de corte (até 80 por cliente). Decisão `ACEITAR`, `RECUSAR`, `CORRIGIR` (com Valor correto) ou `APAGAR` + Responsável. Aplicada, a decisão sai da célula e a coluna Origem mostra quem decidiu |
| Ordem | As decisões das pessoas entram antes das extrações da mesma execução |
| Efeitos | Banco local e a aba "CRM". Nada é escrito no GPT Maker nem em CRM externo |
| Idempotência | Job marcado na mesma transação da gravação; aceitar e recusar só valem para a sugestão que a pessoa viu |
| Falhas | Planilha fora do ar: as extrações seguem e as decisões esperam. Tudo vai para `processing_failures`, no máximo uma vez por hora |
| Estado | **Não ativado** (exige autorização). `… \| SINCRONIZACAO` com o HubSpot de homologação espera a conta do usuário |

### Testes
- `GPTM | VENDEDOR | TESTES | CRM` (`gptmTestCrm00001`): dois clientes fictícios, Google falso, sem chamada externa.
- `GPTM | VENDEDOR | TESTES | CRM REAL` (`gptmTestCrmRea01`): **chama o analista real do sandbox** (14 conversas fictícias, 1 a 2 créditos cada, cria chats sintéticos; exige autorização). Não grava no banco.
- `tests/workflows/crm.test.mjs`; `tests/db/test_crm.py` (aceita nomes de testes, para rodar partes ao mesmo tempo).

## Automação 2 — Recuperador inteligente de oportunidades (D-075)

### GPTM | VENDEDOR | RECUPERADOR | SELECAO (`gptmVenRecSel01`)

| Item | Descrição |
|---|---|
| Gatilho | A cada 5 minutos e "Entrada de teste" (`only_workspace` limita a um cliente). A escolha do dia acontece a partir das 08h00; as outras rodadas avaliam rascunhos, cancelam o que perdeu o sentido e leem a planilha |
| Depende de | Automação 1 (oportunidades), planilha configurada e tarefa `recovery_draft` ligada |
| Quem entra | Oportunidade aberta com nota a partir de 50 (a nota já considera a última mensagem), 3 dias sem mensagem do cliente nem da empresa e no máximo 30 dias parada. Até 10 por dia, uma conversa por pessoa, as de maior nota primeiro |
| Tentativas | 2 por oportunidade, com 7 dias entre elas. Mensagem cancelada não conta; vencida sem decisão só abre o intervalo |
| Rascunho | A IA decide enviar, esperar ou parar. Rascunho com número, link, promoção ou urgência que não está na conversa, no registro ou nas regras do cliente é recusado |
| Para a fila de aprovação | Só com `shadow_mode` desligado, `send_enabled` ligado e canal com envio automático. Nos outros casos, o texto fica na aba "Recuperação" como modo sombra ou abordagem manual |
| Aprovar | Na aba "Aprovações", como qualquer mensagem (vence em 3 dias). Quem envia é o `ACAO \| EXECUTOR`, que relê a conversa antes |
| Cancela sozinho | O cliente escreveu (em qualquer conversa dele), pediu para não ser contatado ou a oportunidade foi fechada |
| Não contatar | Pedido do cliente (regra fixa ou IA) ou `NÃO CONTATAR` na aba "Recuperação". Vale para a pessoa inteira e para mensagens de qualquer automação, até alguém marcar `LIBERAR` |
| Efeitos | Banco local, aba "Recuperação" e pedidos de envio sem aprovação. Nada é enviado por este workflow |
| Idempotência | Um rascunho em andamento por oportunidade; avaliação e pedido na mesma transação; chave do envio `recovery:<retomada>` |
| Falhas | Planilha fora do ar: escolha e avaliação seguem, decisões esperam. Tudo vai para `processing_failures`, no máximo uma vez por hora |
| Estado | **Não ativado** (exige autorização; republicar antes o `ACAO \| EXECUTOR`, ver RUNBOOK) |

### Testes
- `GPTM | VENDEDOR | TESTES | RECUPERADOR` (`gptmTestRecup001`): dois clientes fictícios, Google falso, nenhum envio.
- `GPTM | VENDEDOR | TESTES | RECUPERADOR REAL` (`gptmTestRecRea01`): **chama o analista real do sandbox** (15 conversas fictícias, 1 a 2 créditos cada, cria chats sintéticos; exige autorização). Não grava no banco nem envia.
- `tests/workflows/recovery.test.mjs`; `tests/db/test_recovery.py` (aceita nomes de testes). Conferência antes do envio: `GPTM | CORE | TESTES | CONFERENCIA`.
