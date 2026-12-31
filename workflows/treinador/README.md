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
