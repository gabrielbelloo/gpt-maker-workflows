# Workflows TREINADOR

Gerados por `workflows/tools/build.py` a partir de `templates/`, `src/` e `sql/`. **Nenhum ativo**: ativar exige autorização.

## Automação 24 — auditor e consultor de agentes (D-082)

### GPTM | TREINADOR | AUDITOR | ANALISE (`gptmTreAudAna01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | Todo dia às 09h35 e 15h35 e "Entrada de teste" (`only_workspace`). Só lê quem ainda não foi verificado desde segunda-feira, até 30 agentes por vez |
| Leituras | Cliente CORE, só `GET`: agente, configurações, intenções, treinamentos e ações de inatividade. Agente `role = 'analyzed'`, ativo ou não |
| Regras fixas | Sem comportamento, descrição ou conhecimento; transferência desligada; limite diário que bloqueia; mensagem de inatividade que nunca sai; treinamento repetido, com números diferentes, vazio ou escrito como pergunta; condição vencida; site que não é relido; intenção sem endereço, com endereço de teste ou sem criptografia, sem dizer quando usar, com dado obrigatório sem descrição ou igual a outra |
| Gravação | `agent_snapshots` (textos da última verificação) e `audit_recommendations`, numa transação por agente. O que a verificação não encontrou mais vira `gone` |
| Leitura incompleta | É falha, não verificação: nada é gravado e o próximo horário tenta de novo. Agente apagado no GPT Maker (404) não é falha |
| Segredos | Endereço completo, cabeçalhos, parâmetros e corpo das intenções nunca são guardados, enviados à IA ou mostrados: só o servidor |
| Efeitos | Só o banco local. Nada é alterado no GPT Maker |

### GPTM | TREINADOR | AUDITOR | RECOMENDACOES (`gptmTreAudRec01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | A cada 30 minutos e "Entrada de teste" |
| IA | Tarefa `agent_audit` v1, pelo `ANALISTA \| EXECUTOR`, só quando os textos do agente mudaram: 1 crédito por agente (2 se precisar repetir). Resposta sobre textos que já mudaram é descartada |
| O que vira recomendação | Confiança a partir de 0,6 e trecho que comprova; contradição, conflito e repetição precisam dos dois lados. No máximo 12 por agente |
| Fontes não lidas | A API não entrega o conteúdo de sites, vídeos e documentos: com eles, lacuna vira prioridade baixa, com o aviso de conferir a fonte |
| Mesmo achado em outra semana | Continua na mesma linha, também com outras palavras: casa pelos textos citados e por um trecho em comum |
| Planilha | Abas "Auditoria de agentes" (uma linha por recomendação) e "Agentes verificados" (uma por agente). Aberta fica sempre; decidida ou que sumiu, 30 dias |
| Status de uma pessoa | `APLICADA`, `DESCARTADA` ou `ABERTA`, com o Responsável. Aplicada que continua aparecendo volta; descartada, não |
| Efeitos | Só a planilha. Sem alerta, sem mensagem, sem mudança no agente |
| Dados pessoais | Telefone e e-mail citados nos textos são mascarados na recomendação |

### Testes da automação 24
- `GPTM | TREINADOR | TESTES | AUDITOR` (`gptmTestAudit001`): cenário fictício com a API e o Google falsos.
- `GPTM | TREINADOR | TESTES | AUDITOR REAL` (`gptmTestAudRea1`): 16 agentes fictícios no analista do sandbox. **Gasta créditos: só com autorização.**
- `tests/workflows/auditor.test.mjs` e `tests/db/test_auditor.py`.

## Automação 9 — fábrica de conhecimento (D-083)

Caminho: aviso "não soube responder" → pergunta registrada → grupo → causa e rascunho com fontes → aprovação de uma pessoa → treinamento novo.

### GPTM | TREINADOR | CONHECIMENTO | FONTES (`gptmTreConFon01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | Todo dia às 09h20 e 15h20 e "Entrada de teste" (`only_workspace`). Só lê a fonte ainda não lida desde segunda-feira |
| Fontes | `rules.knowledge_draft.sources` da configuração do cliente: mapa do site (`sitemap.xml`), `llms.txt` ou uma página. Só `https`, no mesmo domínio da fonte, até 200 páginas, 5 por segundo, sem seguir redirecionamento e sem credencial |
| O que guarda | O texto que uma pessoa leria, em trechos, em `knowledge_texts`. Página fora do ar mantém o texto anterior e gera aviso; a que não existe mais (404) sai |
| Efeitos | Só o banco local |

### GPTM | TREINADOR | CONHECIMENTO | REGISTRO (`gptmTreConReg01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | Todo dia às 09h50 e 15h50 e "Entrada de teste" |
| Perguntas | Avisos `onLackKnowLedge` dos últimos 90 dias, de agentes `analyzed`, sem laboratório, analista nem tipos de conversa excluídos. Telefone e e-mail mascarados. A idêntica a uma já agrupada entra no mesmo grupo, sem IA |
| Textos do agente | Cliente CORE, só `GET`, com a mesma leitura da auditoria (24). Só de quem tem pergunta esperando, uma vez por semana ou quando uma pergunta volta |
| Efeitos | Só o banco local |

### GPTM | TREINADOR | CONHECIMENTO | SUGESTAO (`gptmTreConSug01`)

| Item | Descrição |
|---|---|
| Estado | **Não ativado** |
| Gatilho | A cada 30 minutos e "Entrada de teste" |
| IA | `knowledge_cluster` v1 (até 30 perguntas por crédito) e `knowledge_draft` v2 (1 crédito por grupo), pelo `ANALISTA \| EXECUTOR`. Até 10 grupos por agente e semana, os mais perguntados primeiro |
| O que a IA lê | Até 8 trechos públicos e 8 do agente, escolhidos por busca de palavras no banco, mais perfil e comportamento. Nada é enviado a buscadores |
| O que vira pedido | Só "falta de treinamento", com página pública citada, confiança a partir de 0,6 e todo número, endereço e e-mail presentes no trecho. O resto fica na planilha como explicação |
| Planilha | Aba "Perguntas sem resposta". Uma pessoa marca `USAR MEU TEXTO`, `RESOLVIDA`, `DESCARTADA` ou `ABERTA`, com o Responsável |
| Aprovação | Todo texto, da IA ou de uma pessoa, vira um pedido pendente na aba "Aprovações". Quem cria é o `ACAO \| EXECUTOR`, com `POST /v2/agent/{agentId}/trainings` |
| Depois | Criado: resolvida. Rejeitado: descartada. A pergunta que volta reabre e pede outra análise |
| Nunca faz | Alterar ou apagar treinamento, criar sem aprovação, escrever ao cliente |

### Testes da automação 9
- `GPTM | TREINADOR | TESTES | CONHECIMENTO` (`gptmTestConhec01`): cenário fictício com o site, a API e o Google falsos.
- `GPTM | TREINADOR | TESTES | CONHECIMENTO FONTES REAIS` (`gptmTestConFon01`): lê as duas fontes públicas de verdade (119 páginas, cerca de 40 s, sem crédito) para um cliente fictício do banco local e apaga tudo no fim. Rodar de novo se o site mudar de formato.
- `GPTM | TREINADOR | TESTES | CONHECIMENTO REAL` (`gptmTestConRea1`): casos fictícios no analista do sandbox; hoje, os 16 de rascunho com a v2. **Gasta créditos: só com autorização.**
- `tests/workflows/knowledge.test.mjs` e `tests/db/test_knowledge.py`.
