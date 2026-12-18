# Teste — incremento 2.2: credenciais, cliente da API do GPT Maker e tratamento de erros

Data: 2026-12-18 · n8n 3.6.6 local · Dados: sandbox (`3FD62463…`, só tráfego sintético) e valores fictícios.

## Critério
- Credenciais criadas no n8n sem expor segredos em comando, log ou arquivo versionado.
- Cliente (só GET): três envelopes; paginação até a página vazia; limite de páginas; 4xx permanente sem nova tentativa; 5xx/429/rede com até 3 tentativas; `success:false` e `{error}` como falha; entrada inválida, escrita e cliente não cadastrado rejeitados antes da chamada; erro lançado com classe e cliente; mensagem sem corpo da resposta e mascarada.
- Tratamento de erros: classificação, mascaramento de e-mail e telefone, associação ao cliente (NULL se desconhecido), gravação em `processing_failures`.

## Execução
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `node --test tests/workflows/gptmaker-client.test.mjs tests/workflows/error-handler.test.mjs` | Mock | Todos passam | 20/20 |
| `workflows/tools/import_credentials.py` | Integração local | 2 credenciais, dados cifrados | `gptMakerApi` e `postgres` criadas; `data` exportado como texto cifrado |
| `n8n.py run gptmTestGptmCli1` (execução 300) | Integração real (leitura, sandbox) | 8/8 | 8/8 — workspaces `list`; agentes `data`; atendimentos `paged` 479 itens em 6 páginas (5 + vazia), sem IDs repetidos; chats truncados em 2×50; `/v1` → `invalid_input`; cliente desconhecido → `tenant_not_found`; agente inexistente → 404 `{"error":"Agent not found!"}` permanente, 1 tentativa; erro lançado `GPTMAKER_API permanent invalid_input - ws=3FD6…` |
| `n8n.py run gptmTestErrosTr1` (execução 309) | Integração local | 2/2: registro transitório, mascarado e associado ao sandbox; cliente desconhecido com `workspace_id` NULL; registros de teste apagados | 2/2; `… ws=3FD6…: cliente [email] [telefone]`; tabela voltou a 0 linhas |
| `db/seed.py 0002_sandbox_gptmaker_credential.sql` (2×) | Integração local | Versão 2 ativa, idempotente | v1 inativa, v2 ativa com `credential_key = sandbox` |

Cenários cobertos: caminho feliz, dados incompletos/inválidos, isolamento (cliente não cadastrado, inativo, credencial desconhecida), reprocessamento (seed repetido), falha da API (404 real; 5xx/429/rede por mock). Duplicidade e fora de ordem não se aplicam a este incremento.

## Problemas encontrados e correções
- `n8n execute` do 3.6.6 não devolve os dados da execução → `workflows/tools/n8n.py` lê a última execução `cli` do banco interno do n8n (somente leitura).
- O community node do WAHA escreve logs no stdout do CLI → filtrados na leitura.
- Subworkflow chamado por ID precisa estar publicado ("Workflow is not active and cannot be executed") → os testes embutem o JSON do subworkflow; publicar os CORE exige autorização.
- No modo "um por item", o erro do subworkflow derrubou a execução inteira mesmo com `continueRegularOutput` → o caso de erro lançado roda num node próprio com saída de erro.
- O Error Workflow não dispara para execuções manuais ou do CLI → o caminho de gravação foi testado por um segundo gatilho (subworkflow) no próprio workflow de erros.

## Publicação (autorizada pelo usuário em 2026-12-18)
| Teste | Tipo | Esperado | Obtido |
|---|---|---|---|
| `n8n publish:workflow` nos dois CORE | Local | `activeVersionId` = versão importada | Os dois publicados, versão atual |
| `n8n.py run gptmTestFalhaPr1` (execução 312) | Integração real (leitura) | Chamada por ID executa a versão publicada; falha lança erro e o tratamento grava | 404 `Agent not found!` lançado; linha em `processing_failures` com workflow do cliente, nó `Montar resultado`, `workspace_id` do sandbox; linha apagada depois |
| Error Workflow do chamador pelo CLI | Integração local | Segunda linha, do chamador | **Não gravou**: n8n 3.6.6 responde "Transaction is not started yet" ao chamar o Error Workflow pelo CLI. Pendente de verificação com gatilho real |

## Revisão (subagente `workflow-reviewer`) e correções
- Cliente aceitava POST/PUT/DELETE sem aprovação nem idempotência → só GET (D-047).
- HTTP Request seguia redirecionamentos (risco de levar a credencial a outro host, hipótese) → `followRedirects: false`, conferido por teste.
- Execuções com erro guardavam dados crus; a mensagem de erro levava o corpo inteiro da resposta → `saveDataErrorExecution: none` no cliente, `saveDataSuccessExecution: none` no tratamento de erros, mensagem só com `error`/`message` da API, mascarada.
- `workspace_id` não era gravado nas falhas → `ws=` na mensagem e conferência no cadastro (NULL se desconhecido).
- Roteamento de credencial em dois lugares → índice calculado no JS + teste que confere lista, saídas e nodes HTTP.
- Caminho com `{}`/`//` e `page`/`pageSize` na query com paginação → rejeitados.
- JSON embutido nos testes podia ficar defasado → `build.py` gera em memória até estabilizar.
- Aceitos sem mudança: biblioteca JS inteira em cada Code node (gerado pelo build, verificado por `--check`); nomes de nodes sem acento (padrão dos nomes de workflow).

## Pendente
- Error Workflow do workflow chamador: verificar na primeira automação com gatilho real (no CLI falha por limitação do n8n).
- Nova tentativa por 5xx/429/timeout só foi testada por mock (a API real não falhou durante os testes).
