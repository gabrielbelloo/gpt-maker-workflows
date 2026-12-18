# Workflows CORE

Componentes compartilhados (não são automações de negócio). Os arquivos `*.json` desta pasta são **gerados** a partir de `templates/` por `python -I workflows/tools/build.py`; o JavaScript dos Code nodes fica em `src/` e é testado em `tests/workflows/`. Não edite o JSON gerado: edite o modelo ou o `src/` e gere de novo.

Todos os arquivos versionados têm `active: false`. **Publicar/ativar exige autorização expressa do usuário.**

Publicados no n8n local (autorização do usuário em 2026-12-18): `GPTM | CORE | GPTMAKER | CLIENTE` e `GPTM | CORE | ERROS | TRATAMENTO`. Importar de novo cria uma versão nova que **não** fica publicada sozinha: depois de importar, publique outra vez (`n8n publish:workflow --id=<id>`, comando no RUNBOOK). Os workflows de teste nunca são publicados.

## GPTM | CORE | GPTMAKER | CLIENTE (`gptmCoreGptmCli1`)
Cliente único da API do GPT Maker para os demais workflows. **Só leitura (GET)**: escritas entram quando existir a fila de aprovação com chave de idempotência (D-047).

| Item | Descrição |
|---|---|
| Gatilho | Execute Workflow Trigger (dados repassados como vieram). Uma requisição por chamada |
| Entradas | `workspace_id` (obrigatório), `method` (só `GET`), `path` (começa com `/v2/`, sem `{}`, `//`, `..`, `?`, `@`), `query` (objeto de valores simples; com `paginate`, sem `page`/`pageSize`), `paginate`, `page_size` (1–100, padrão 100), `max_pages` (1–1000, padrão 50), `timeout_ms` (1000–120000, padrão 30000), `return_errors` |
| Saída (sucesso) | `{ok: true, workspace_id, status, attempts, envelope, data}`; com paginação, `data` é a lista de todas as páginas e vêm também `count`, `pages_read`, `truncated` |
| Saída (falha) | Com `return_errors: true`: `{ok: false, error_class, error_code, error, status}`. Sem: lança `GPTMAKER_API <transient\|permanent> <código> <status> ws=<workspace>: <mensagem>`. A mensagem é só o campo `error`/`message` da API, mascarada e truncada, nunca o corpo inteiro |
| Efeitos externos | Nenhum (só leitura). Idempotente |
| Isolamento | O `workspace_id` precisa estar em `tenants` com status `active`; a credencial vem de `tenant_configs.config.gptmaker.credential_key` e o node HTTP só envia a credencial a `https://api.gptmaker.ai`, sem seguir redirecionamentos |
| Erros | 4xx, `success:false` e corpo só com `{error}` → permanente, sem nova tentativa. 5xx, 429, timeout e falha de rede → transitório; nova tentativa só em GET, até 3 tentativas (espera 2 s e 4 s) |
| Paginação | `page`/`pageSize` até a página vazia; para no `max_pages` e marca `truncated: true`. Para volumes grandes, pagine no chamador com `paginate: false` |
| Dados de execução | Não guarda execuções, nem as com erro (`saveDataSuccessExecution` e `saveDataErrorExecution: none`), para não reter dados pessoais no n8n |

Novo cliente com outra credencial: criar a credencial no n8n, acrescentar a chave ao fim de `KNOWN_CREDENTIALS` (`src/gptmaker-client.js`), aumentar `numberOutputs` do node "Escolher credencial" e ligar a nova saída a uma cópia do node HTTP com a nova credencial (D-044). O teste unitário confere que lista, saídas e nodes HTTP batem.

## GPTM | CORE | ERROS | TRATAMENTO (`gptmCoreErrosTrt`)
| Item | Descrição |
|---|---|
| Gatilhos | Error Trigger (configurado como Error Workflow dos demais) e Execute Workflow Trigger (para fluxos que tratam o erro no próprio caminho e querem registrá-lo), com o mesmo formato de evento |
| Saída | Linha em `processing_failures` (`workflow`, `node`, `error_class`, `error_message`, `input_ref = execution:<id>`, `workspace_id`), devolve o `id` |
| Cliente | `workspace_id` vem do campo do evento ou do `ws=` da mensagem; só é gravado se existir em `tenants` (senão NULL) |
| Classificação | Mensagem `GPTMAKER_API <classe>` usa a classe informada; senão, timeout/ECONNRESET/429/5xx → transitório, resto → permanente |
| LGPD | E-mails viram `[email]` e sequências de 8+ dígitos viram `[telefone]` antes de gravar |
| Dados de execução | Execuções bem-sucedidas não são guardadas (o evento chega sem máscara). As com erro são guardadas, porque são o único registro de uma falha do próprio tratamento (ex.: Postgres fora) |
| Disparo automático | Confirmado por teste com o tratamento publicado: falha do cliente chamado por ID gravou `workflow = GPTM \| CORE \| GPTMAKER \| CLIENTE`, nó `Montar resultado`, cliente associado. Uma falha que passa por subworkflow gera um registro do subworkflow e outro do chamador (causa única, dois `input_ref`) |
| Limitação | Pelo CLI, o Error Workflow do workflow **chamador** falha no n8n 3.6.6 ("Transaction is not started yet", SQLite do n8n). O do subworkflow funciona. Conferir o do chamador na primeira automação com gatilho real |

## Workflows de teste (executados pelo CLI, nunca publicados)
| Workflow | O que testa |
|---|---|
| `GPTM \| CORE \| TESTES \| CLIENTE GPTMAKER` (`gptmTestGptmCli1`) | 8 casos contra o sandbox, só leituras: três envelopes, paginação até página vazia, limite de páginas, caminho inválido, cliente não cadastrado, 404, erro lançado |
| `GPTM \| CORE \| TESTES \| FALHA PROPOSITAL` (`gptmTestFalhaPr1`) | Chama o cliente **publicado** pelo ID com um agente inexistente; a execução falha de propósito e o tratamento de erros deve gravar a falha (conferir em `processing_failures` e apagar o registro) |
| `GPTM \| CORE \| TESTES \| ERROS` (`gptmTestErrosTr1`) | Dois eventos de erro fictícios → registros classificados, mascarados, com cliente conhecido associado e desconhecido como NULL → apaga os registros de teste |

O `build.py` gera os workflows em memória até estabilizar, então o JSON embutido nos testes é sempre o da versão atual. Os testes chamam os subworkflows passando o JSON gerado (Execute Workflow com origem "parâmetro"), porque o n8n 3.6.6 só executa por ID um subworkflow publicado.

## Comandos
```powershell
python -I workflows/tools/build.py
```
```powershell
python -I workflows/tools/n8n.py import workflows/core/gptm-core-erros-tratamento.json workflows/core/gptm-core-gptmaker-cliente.json workflows/core/gptm-core-testes-cliente-gptmaker.json workflows/core/gptm-core-testes-erros.json workflows/core/gptm-core-testes-falha-proposital.json
```
```powershell
python -I workflows/tools/n8n.py run gptmTestGptmCli1
```
```powershell
python -I workflows/tools/n8n.py run gptmTestErrosTr1
```
```powershell
node --test tests/workflows/gptmaker-client.test.mjs tests/workflows/error-handler.test.mjs
```
