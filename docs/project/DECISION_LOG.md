# Registro de decisões

Formato: ID · data · decisão · contexto/justificativa · quem decidiu. Detalhes das perguntas em `GRILL_DECISIONS.md`.

| ID | Data | Decisão | Justificativa | Decidiu |
|---|---|---|---|---|
| D-001 | 2026-12-16 | Escopo fechado nas 13 automações / 4 módulos | Prompt mestre | Usuário |
| D-002 | 2026-12-16 | Arquitetura multi-cliente (cliente = workspace), piloto com um cliente | Automações podem ir para clientes-chave | Usuário |
| D-003 | 2026-12-16 | n8n local na stack `n8n-waha-local` | Ambiente existente | Usuário |
| D-004 | 2026-12-16 | Banco `gptm_intel` no Postgres da stack | Menos serviços para manter; isolado do n8n | Usuário (recomendação aceita) |
| D-005 | 2026-12-16 | GPT Maker como provedor de IA via agentes analistas; Gemini gratuito vetado | Créditos ilimitados; termos do Gemini gratuito proíbem dados pessoais e usam dados para treino | Usuário |
| D-006 | 2026-12-16 | Registro comercial canônico + adaptadores; HubSpot gratuito só para homologação | Não há CRM; integração genérica pedida | Usuário |
| D-007 | 2026-12-16 | Alertas por canal WhatsApp não oficial no GPT Maker sem agente; WAHA alternativa | Preferência do usuário; `start-conversation` só existe para WhatsApp não oficial | Usuário |
| D-008 | 2026-12-16 | Filas, aprovações e relatórios no Google Sheets | Preferência do usuário | Usuário |
| D-009 | 2026-12-16 | Escrita externa sempre com aprovação humana na fase inicial | Segurança; autonomia liberada depois por métricas | Usuário |
| D-010 | 2026-12-16 | Histórico de ~90 dias + webhooks; retenção 12 meses | Análises precisam de base histórica; LGPD | Usuário |
| D-011 | 2026-12-16 | Automação 14 logo após a infraestrutura | Só leituras; valida a infraestrutura com baixo risco | Usuário |
| D-012 | 2026-12-16 | Critério de produção: testes + ≥80% em ~50 rotulados + 2 semanas sombra + aprovação | Qualidade verificável | Usuário |
| D-013 | 2026-12-16 | Docs pt-BR; código em inglês `snake_case`; padrão `GPTM \| MODULO \| AUTOMACAO \| FUNCAO` | Convenção | Usuário |
| D-014 | 2026-12-16 | Agente faz commit, push, validação e merge das próprias branches neste repo | Autorização do usuário | Usuário |
| D-015 | 2026-12-16 | Subagentes limitados a dois (pesquisa de docs e revisão de workflow), ambos somente leitura | Evitar arquivos sem valor; prompt 4.6 | Agente |
| D-016 | 2026-12-17 | Fixar imagens nas versões já presentes (n8n 2.18.4, Postgres 18.3, Redis 8.6.2), sem upgrade | Autorização R2-Q3; fixar sem mudar comportamento; upgrade do n8n é decisão separada | Agente (dentro da autorização) |
| D-017 | 2026-12-17 | Portas da stack só em 127.0.0.1; Postgres no host em 5434 | Autorização R2-Q3 | Agente (dentro da autorização) |
| D-018 | 2026-12-17 | WAHA exige API key (hash sha512) e senhas; WAHA e Redis ficam parados | Autorização R2-Q3; workflow ativo do usuário pode responder no WhatsApp se o WAHA subir | Agente |
| D-019 | 2026-12-17 | Papel `gptm_intel` sem privilégios elevados, dono do banco `gptm_intel` | Menor privilégio | Agente (dentro da autorização R2-Q4) |
| D-020 | 2026-12-17 | Instalar `@gptmaker/n8n-nodes-gptmaker@1.0.5` no n8n local (manual, versão exata, `--ignore-scripts`) | Node verificado; usuário autorizou | Usuário |
| D-021 | 2026-12-17 | Atualizar o n8n para 3.6.6, após backup e ensaio numa cópia do volume | Usuário autorizou; versão estável atual | Usuário |
| D-022 | 2026-12-17 | `N8N_UNVERIFIED_PACKAGES_ENABLED=true` | Preservar o `n8n-nodes-waha` do usuário, que deixaria de carregar no 3.x | Agente |
| D-023 | 2026-12-17 | Subir o WAHA (fixado em 2026.9.2) e atualizar a credencial `WAHA account` no n8n | Usuário autorizou; credencial precisa da nova chave | Usuário |
| D-024 | 2026-12-17 | Enviar e mesclar `chore/gptm-local-hardening` na `main` do `n8n-waha-local` | Usuário autorizou | Usuário |
| D-025 | 2026-12-17 | Workspace atual vira sandbox; piloto no workspace real (token futuro) | Grill R5-Q1 | Usuário |
| D-026 | 2026-12-17 | Benchmark do analista com modelos de vários provedores, créditos liberados | Grill R5-Q2 | Usuário |
| D-027 | 2026-12-17 | Canal `test` renomeado para `GPTM \| ALERTAS` | Grill R5-Q3 | Usuário |
| D-028 | 2026-12-17 | Benchmark para antes de cada modelo se o saldo ficar abaixo de 100 créditos | Não deixar o agente real do sandbox sem créditos | Agente |
| D-029 | 2026-12-17 | Carlito convertido em `GPTM \| ANALISTA \| POC` (backup local, 7 treinamentos removidos) | Usuário: "pode modificá-lo da forma que for necessário" | Usuário |
| D-030 | 2026-12-18 | Modelo padrão dos analistas: `GPT_6_LUNA`; alternativa `CLAUDE_5_5_HAIKU` | Benchmark: 100% nas 2 rodadas, 1 crédito, ~4 s; alternativas: Haiku 98%, V4 Flash 97%, GPT-6.1 Sol 97% a 5 créditos | Agente (R5-Q2 delegou a escolha) |
| D-031 | 2026-12-18 | `contextId` dos analistas: `gptm-analyst-` + 20 hex (≤52 caracteres) | Limite confirmado por teste | Agente |
| D-032 | 2026-12-18 | Widget "Chat do site - Gabriel Modas" desvinculado do agente analista (`PUT /v2/channel/{id}` com `agentId: null`) | Evitar respostas em JSON a visitantes reais | Usuário |
| D-033 | 2026-12-18 | Desenvolvimento e testes com conversas fictícias no sandbox; homologação com ~50 conversas reais do workspace real por automação, propostas pelo agente e rotuladas pelo usuário | Grill R6-Q1 | Usuário |
| D-034 | 2026-12-18 | Canal Z_API "teste" (conectado, trial sem prazo) é o canal de testes do sandbox | Usuário | Usuário |
| D-035 | 2026-12-18 | Canal `GPTM \| ALERTAS` recriado (`POST /v2/workspace/{id}/create-channel`, tipo `WHATSAPP`, sem agente; id `3FDD0BEC…`) | O anterior sumiu da conta; usuário escolheu recriar | Usuário |
| D-036 | 2026-12-18 | Proposta da Fase 1: API como fonte de verdade com reconciliação periódica; webhook como sinal | 11 das 13 automações funcionam só com a API; contrato de webhook desconhecido | Agente (aguarda aprovação) |
| D-037 | 2026-12-18 | Proposta: fila de análises no Postgres (`SKIP LOCKED`), sem Redis | Volume previsto pequeno; menos infraestrutura | Agente (aguarda aprovação) |
| D-038 | 2026-12-18 | Proposta: ordem interna 15→1→16→2, 18→7→21→8, 24→9→10 | Dependências entre automações; módulos inalterados | Agente (aguarda aprovação) |
| D-039 | 2026-12-18 | Analista de IA roda no sandbox durante o piloto (separado do workspace real; usuário recarrega os créditos). Para cada cliente-chave, configuração `analysis_workspace_id`/`analyst_agent_id` decidida na entrada do cliente (workspace do usuário ou do cliente) | Chamadas criam chats/atendimentos e consomem créditos no workspace do analista; cobrança e LGPD variam por cliente | Usuário (R7-Q1) |
| D-040 | 2026-12-18 | Análises por conversa: cada mensagem do cliente agenda a análise, que roda após 15 min sem mensagem nova (prazo configurável por cliente); a automação 4 roda no fim do atendimento, sem espera | Uma análise por conversa ativa, não por mensagem (custo) | Usuário (R7-Q2) |
| D-041 | 2026-12-18 | Migrações por executor próprio em Python (`db/migrate.py`) via `docker exec` + `psql`, com reversão e checksum | Sem dependências novas (sem psycopg nem ferramenta de migração); psql e pg_dump já existem no container | Agente |
| D-042 | 2026-12-18 | Backup do `gptm_intel` com `pg_dump -Fc` fora dos repositórios, 14 cópias, teste de restauração em banco temporário | Restauração verificável; dados pessoais fora do git | Agente |
| D-043 | 2026-12-18 | `processing_failures.workspace_id` pode ser nulo | Falhas antes de identificar o cliente (segredo inválido) precisam ser registradas; tabela operacional, não de negócio | Agente |
| D-044 | 2026-12-18 | Cliente CORE da API do GPT Maker com HTTP Request + credencial `gptMakerApi` (não o node verificado). Uma credencial por conta GPT Maker, escolhida por `tenant_configs.config.gptmaker.credential_key` e por uma saída fixa no node "Escolher credencial" | O node verificado não expõe o status HTTP, não pagina até a página vazia e não permite repetir só leituras; o n8n não escolhe credencial por expressão | Agente |
| D-045 | 2026-12-18 | Workflows versionados como modelos (`workflows/<modulo>/templates/`) + JavaScript em `src/` testado com `node --test`; JSON final gerado por `workflows/tools/build.py` e importado pelo CLI | Lógica dos Code nodes testável fora do n8n; JSON gerado sempre igual ao modelo (`--check`) | Agente |
| D-046 | 2026-12-18 | Testes de workflow chamam subworkflows com o JSON embutido; os subworkflows CORE só serão publicados com autorização do usuário | n8n 3.6.6 só executa por ID subworkflow publicado; publicar exige autorização (AGENTS §7) | Agente |
| D-047 | 2026-12-18 | O cliente CORE do GPT Maker é só de leitura (GET). Escritas entram junto com a fila de aprovação (incremento 2.6), exigindo `approval_id` conferido no banco e chave de idempotência | Regra do projeto: toda escrita externa passa por aprovação e idempotência; nada hoje precisa escrever | Agente |
| D-048 | 2026-12-18 | Sincronização pela API: por cliente, com trava (`sync_locks`); 1ª execução importa 90 dias; lê agentes, canais, atendimentos (72 h + abertos `RUNNING`/`WAITING` até 30 dias) e chats (até a marca d'água − 5 min); mensagens dos chats com atividade nova em lotes de 25, chat concluído só se a leitura chegou ao início ou à última mensagem gravada; chat com falha espera de 1 h a 24 h; marca d'água só avança com leitura completa e nunca passa de agora; limites por cliente em `config.sync`, validados; falhas vão para `processing_failures` com o cliente | Listas sem filtro de data (só ordem decrescente); status de atendimento muda sem mudar `startAt`; paginação de mensagens irregular; nada pode ser pulado em silêncio | Agente |
| D-049 | 2026-12-18 | Tráfego sintético: `chats.is_synthetic` quando o `contextId` começa com `gptm-` ou o agente tem papel `analyst`/`lab`. Mensagens sintéticas são gravadas (testam o caminho) e ficam fora das análises | Os chats dos analistas e do laboratório não podem contaminar as automações | Agente |
| D-051 | 2026-12-19 | Ingestão de webhooks: uma URL por evento `/webhook/gptm/{segredo}/{evento}`; cliente pelo sha256 do segredo; agente precisa estar no cadastro do cliente e `workspaceId` (se vier) bater; bruto guardado mesmo quando rejeitado (403/400) para estudar o contrato; deduplicação por ID nativo ou hash do corpo; recusa sem cliente registrada no máximo 1×/hora por motivo | Contrato sem amostra real; isolamento entre clientes; não perder evento por validação rígida demais; evitar inundação do registro de falhas | Agente |
| D-052 | 2026-12-19 | Normalização só por varredura a cada minuto (a ingestão não a chama), um statement por evento, espera crescente 5 min → 2 h e `failed` após 10 tentativas | Resposta do webhook rápida e sem depender de subworkflow publicado; evento venenoso isolado (revisão); chat pode só existir após a sincronização | Agente |
| D-050 | 2026-12-18 | Consultas SQL dos workflows em `workflows/<modulo>/sql/`, embutidas pelo `build.py` e testadas no Postgres com `PREPARE`/`EXECUTE` (`tests/db/`) | A mesma consulta roda no workflow e no teste | Agente |

## Decisões aguardando o usuário

## Sugestões opcionais (fora do escopo — não implementar)
_Nenhuma registrada._
