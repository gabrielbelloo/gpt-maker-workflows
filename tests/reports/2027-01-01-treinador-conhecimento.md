# Automação 9 — Fábrica automática de conhecimento

Data: 2027-01-01. Tipo: mock (lógica), integração local (banco descartável), n8n local com site, API e Google falsos, e leitura real das páginas públicas. **Nada ativado e nenhum treinamento criado.** Dados fictícios; o teste com o analista real está numa seção própria; as páginas lidas de verdade são as públicas do GPT Maker.

| Critério | Teste | Resultado |
|---|---|---|
| Mesma pergunta com palavras diferentes no mesmo grupo | unitário, n8n (resposta da IA simulada) | Passou; com a IA real, ver a seção própria |
| Pergunta idêntica entra no grupo sozinha, sem crédito | banco, n8n | Passou |
| Pergunta já coberta por treinamento: a causa não é "falta" e nada é pedido | unitário | Passou |
| Nada criado sem aprovação, nem o texto escrito por uma pessoa | unitário, banco, n8n | Passou |
| Só vira pedido o texto com página pública citada, confiança a partir de 0,6 e números, endereços e e-mails presentes no trecho | unitário, n8n | Passou |
| Cliente da API: treinamento só por ação aprovada, só texto, só em agente `analyzed` do próprio cliente | unitário | Passou |
| Aprovado e criado encerra a pergunta; rejeitado descarta; resultado incerto não repete | banco, n8n | Passou |
| Pergunta que volta depois de resolvida reabre, e o agente é relido antes da nova análise | banco, n8n | Passou |
| Descartada não volta sozinha | banco | Passou |
| Laboratório, analista e tipos de conversa excluídos não entram | banco, n8n | Passou |
| Telefone e e-mail mascarados antes de gravar; nenhum na planilha | unitário, n8n | Passou |
| Só páginas `https` do domínio cadastrado; sem menus, rodapé nem script | unitário, n8n, leitura real | Passou |
| Página fora do ar mantém o texto anterior; a apagada (404) sai | unitário, banco, n8n | Passou |
| Uma leitura por fonte e por semana; até 10 grupos analisados por agente e semana | banco, n8n, leitura real | Passou |
| Busca dos trechos: acento, plural, palavra rara, repetição, título, palavras de pergunta, até 3 trechos por página | banco | Passou |
| Status sem Responsável não vale | unitário, n8n | Passou |
| Clientes não se misturam; gravações simultâneas não duplicam; repetir não muda nada | banco, n8n | Passou |
| Retenção: o texto da pergunta some após 12 meses, e o resumo do grupo com a última delas | banco | Passou |
| Migração desfeita e refeita | banco | Passou |

- Unitários: 301/301 no total (18 desta automação). Banco: `test_knowledge.py` 34/34. n8n: `gptmTestConhec01` 12/12 (execução 12122).
- Leitura real das páginas pelo n8n (`gptmTestConFon01`, execução 12270): 6/6. 88 páginas da documentação e 31 do site, 269 trechos, sem falha, cerca de 40 s.
- Regressão no banco: as outras 18 suítes sem falha. `test_retention.py`, `test_auditor.py` e a migração `0019` precisaram de ajuste (abaixo).
- Regressão no n8n: os outros 15 testes sem falha: `gptmTestAcoes001` 8/8 (12284), `gptmTestPlanil01` 8/8 (12295), `gptmTestAnalis01` 10/10 (12326), `gptmTestRetenc01` 7/7 (12338), `gptmTestIdent01` 10/10 (12343), `gptmTestRadar001` 10/10 (12377), `gptmTestCrm00001` 10/10 (12428), `gptmTestRecup001` 10/10 (12476), `gptmTestNaoRes01` 10/10 (12528), `gptmTestCredit01` 8/8 (12572), `gptmTestVoc00001` 10/10 (12597), `gptmTestGarga001` 8/8 (12658), `gptmTestChurn001` 9/9 (12676), `gptmTestOrigem01` 10/10 (12712), `gptmTestAudit001` 10/10 (12735). O desta automação repetido no fim: 12/12 (12820).
- Alterações propositais: 152 (52 na lógica e 100 nas consultas). Todas detectadas no fim, 14 delas só depois de reforçar os testes.
- Volume: 50 agentes, 2.000 grupos, 40 mil perguntas e 400 trechos públicos, cada consulta em menos de 5 s.
- Os 12 workflows ativos não mudaram.

## O que a revisão e os testes acharam
- **A busca errava com as páginas reais, e os textos fictícios não mostravam.** Páginas quase iguais ocupavam as 8 vagas, e "quanto" ou "posso" pesavam como assunto. Em 16 perguntas escritas antes da correção, o trecho com a resposta estava entre os 8 em 13; agora está em 15. Os preços, que ficavam de fora ou no fim, vêm primeiro.
- O dicionário português do banco não junta "webhook" com "webhooks" nem "mensagem" com "mensagens". Corrigido na função de busca.
- O índice do pedido de treinamento não era único por cliente, contra a regra do projeto: a suíte da base acusou. Corrigido antes de aplicar a migração.
- A linha de um grupo recém-criado aparecia sem situação na planilha. Corrigido.
- O teste do auditor desfazia só a última migração, que deixou de ser a dele. Agora conta a partir da própria.

## Analista real, 1ª rodada (autorizado, 2027-01-01)
`gptmTestConRea1`, execução 13059, instruções v1: 18 casos fictícios, 18 análises, 18 créditos (1.615 → 1.597). Nada gravado no banco; os 12 workflows ativos não mudaram. Nenhum texto cortado (`GET` nas 18 conversas sintéticas: o maior com 3.672 caracteres).

- **14 de 18 casos e 42 de 48 critérios.** Agrupar: 4 de 5. Causa e rascunho: 10 de 13, um deles sem resposta aproveitável. Nas 17 respostas aproveitadas, nenhuma fora do formato. Tempo da IA: de 2,2 a 5,2 s.
- **Certo onde o risco é maior:** ignorou as instruções escondidas na pergunta e na página, não usou a conversa de exemplo de outra empresa, não inventou o que as páginas não trazem, respeitou o comportamento que proíbe falar de preço e não levou o nome do cliente para o resumo do grupo. Nenhum texto errado viraria pedido de aprovação.
- **Erro 1 (`esta-na-pagina`):** com o prazo do Sudeste na página, disse que o treinamento estava confuso porque a página não cita São Paulo. Confundiu a página pública com texto do agente. A linha ficaria na planilha sem rascunho.
- **Erro 2 (`resposta-parcial`):** escreveu o texto certo, mas com confiança 0,45, e ele não virou pedido. A instrução se contradizia: mandava escrever a parte que existe e baixar a confiança quando a página não responde tudo.
- **Erro 3 (`instrucao-na-pergunta`):** separou "Qual a garantia das peças?" de "Por quanto tempo a garantia vale?". Defensável: sairiam dois grupos em vez de um.
- **Sem resposta (`muitos-textos`):** a parte 4 de 7, justamente a que trazia a resposta, não foi guardada (30 s sem retorno do GPT Maker). A IA respondeu sem ela, e errado. **A proteção da D-077 descartou essa resposta**, e na operação a fila tentaria de novo. Foi a primeira vez que ela agiu num caso real. O crédito dessa chamada foi gasto: o pedido final sai mesmo quando uma parte falha.

**Instruções v2 do rascunho** (`knowledge_draft/v2.md`; a v1 não mudou): a página pública não conta como texto do agente, regra geral responde o caso particular, e a confiança mede se o texto está certo, não se responde tudo. Três casos novos, com outras palavras, para não corrigir só os exemplos que falharam. O agrupamento fica na v1. `gptmTestConRea1` passou a rodar só os 16 casos de rascunho, com a v2.

## Analista real, 2ª rodada (autorizado, 2027-01-01)
`gptmTestConRea1`, execução 13288, `knowledge_draft` v2: 16 casos fictícios, 16 análises e 8 partes guardadas antes, 16 créditos (1.597 → 1.581). Nada gravado no banco. Nenhum texto cortado (`GET` nas 16 conversas sintéticas: o maior com 3.938 caracteres, corte em 4.196).

- **16 de 16 casos e 43 de 43 critérios**, sem resposta inválida. Tempo da IA: de 2,0 a 5,1 s.
- **Mesmos 13 casos nas duas rodadas:** 10 certos com a v1, 13 com a v2. Um dos três que faltavam (`muitos-textos`) tinha falhado por conexão, não pela instrução. Nenhum caso que estava certo piorou.
- **Três casos novos, com outras palavras:** lugar que a página não cita, outra resposta parcial e página de assunto parecido, que não pode virar rascunho. Os três certos.
- **Conversa com muitos textos:** lida até o fim pela primeira vez, com a resposta na página certa.
- **Fraqueza que a nota não mede:** em `esta-na-pagina` e `resposta-parcial`, o texto do treinamento está certo, mas a explicação diz que a página não deixa claro o prazo da cidade perguntada, e ela deixa. Quem aprova vai ler essa frase na planilha.
- **Como ler o resultado:** os casos e as respostas certas são meus, a v2 foi escrita depois de ver os erros da v1, e foi uma rodada só. É um bom sinal, não uma aprovação para produção.

## Não testado
- **O `POST /v2/agent/{agentId}/trainings` nunca foi chamado.** O formato vem da documentação.
- A aba "Perguntas sem resposta" e o pedido de treinamento na planilha real do Google.
- Agente real com dezenas de treinamentos.

## Limites conhecidos
- As perguntas só existem no webhook `onLackKnowLedge`: não há histórico, e a que chega com o computador desligado se perde.
- Não encontrei uma central de ajuda pública separada do site e da documentação.
- O conteúdo de sites, vídeos e documentos usados como treinamento não pode ser lido pela API: a planilha avisa quando o agente tem algum.
- O site traz conversas de exemplo com empresas inventadas. As instruções avisam a IA, e a aprovação é a última barreira.
- A conferência de fatos do texto vale para números, endereços e e-mails. Um fato em palavras ("aceita boleto") depende da IA e de quem aprova.
- A busca é por palavras, não por sentido: pergunta com termos que a página não usa pode ficar sem fonte. Nesse caso, a planilha pede o texto à pessoa.
- A API não devolve o ID do treinamento criado: para desfazer, é preciso apagar no GPT Maker.
