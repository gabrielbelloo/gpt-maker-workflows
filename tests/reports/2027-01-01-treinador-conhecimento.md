# Automação 9 — Fábrica automática de conhecimento

Data: 2027-01-01. Tipo: mock (lógica), integração local (banco descartável), n8n local com site, API e Google falsos, e leitura real das páginas públicas. **Nada ativado, nenhum treinamento criado, nenhuma chamada ao analista real.** Dados fictícios; as páginas lidas de verdade são as públicas do GPT Maker.

| Critério | Teste | Resultado |
|---|---|---|
| Mesma pergunta com palavras diferentes no mesmo grupo | unitário, n8n (resposta da IA simulada) | Passou; falta medir com a IA real |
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

## Não testado
- **Nenhuma chamada à IA real com estas instruções.** `gptmTestConRea1` está pronto: 18 casos, 18 chamadas e 7 partes guardadas antes, de 18 a 36 créditos. Precisa de autorização.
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
