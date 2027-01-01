# Modelo de dados

Status: **aprovado com a Fase 2 (2026-12-18)**. Aplicado: `0001_core_base` e `0002_conversations` (tabelas marcadas abaixo). As migrações em `db/migrations/` são criadas na Fase 2, por incremento, somente com as tabelas que o incremento usa.

## Regras gerais
- Banco `gptm_intel` (PostgreSQL 18), papel próprio, separado do banco do n8n.
- Toda tabela de negócio tem `workspace_id text NOT NULL` e chave primária que o inclui.
- IDs do GPT Maker são `text` (formatos variam: confirmado por teste). IDs internos `uuid`.
- Datas `timestamptz` em UTC (a API devolve epoch em ms; conversão na normalização).
- Chaves únicas garantem idempotência; gravações usam `INSERT … ON CONFLICT`.
- Nomes em inglês, `snake_case`, tabelas no plural.
- Retenção (D-059, migração `0006`): após 12 meses o conteúdo é apagado e a linha fica (`purged_at` marca o expurgo em `messages`, `inbound_events`, `analyst_runs`, `external_actions`): `messages.text/media/referral`, `interactions.observation`, `inbound_events.payload/headers` (só encerrados), `interaction_events.details.summary/observation`, `analyst_runs.output`, `external_actions` corpo/resumo/observação/resposta (só encerradas), `opportunity_signals.value/evidence_quote`, valores e trechos de `commercial_fields`, `commercial_field_changes` e `commercial_suggestions` (cada linha pela própria data; sugestão pendente é encerrada), rascunho e motivo de `recovery_attempts`, trecho de `contact_opt_outs` (o pedido de não contato continua valendo), resumo e trecho de `voc_items` (assunto, tipo e data ficam); `processing_failures` apagada. Trigger `messages_keep_purged` impede regravar o texto. Contatos sem atividade há 12 meses: `contacts.name/phone_e164/email` anonimizados; `interaction_events.context_id` com mais de 12 meses apagado (D-061, migração `0007`). `chats.context_id` fica (faz parte do `chat_id` em chats de API; limitação da D-061).
- Identificador de chat (D-064, migração `0008`): após 12 meses sem atividade, `chat_id` passa de `<canal>-<telefone>` para `<canal>-anon-<código>` em `chats`, `messages`, `interactions` e `analysis_jobs.subject_id`; `chats.anonymized_at` marca a troca.

- Planilha (D-070): não tem tabela própria; as abas são geradas de `external_actions`, `daily_credit_usages` e `credit_balance_snapshots`.

## Tabelas

### Cadastro e configuração
| Tabela | Chave | Colunas principais | Uso |
|---|---|---|---|
| `tenants` ✅ | `workspace_id` | `name`, `status`, `webhook_secret_hash`, `created_at` | Cliente = workspace |
| `tenant_configs` ✅ | `workspace_id, version` | `config jsonb` (validado), `active`, `created_by`, `created_at` | Regras, limites, produtos, telefones de alerta, planilha, adaptador de CRM, modo sombra, workspace do analista, chave da credencial do GPT Maker (`gptmaker.credential_key`) |
| `agents` ✅ | `workspace_id, agent_id` | `name`, `type`, `model`, `role` (`analyzed`/`analyst`/`lab`/`ignored`), `active`, `synced_at` | Validação de eventos, 24 |
| `channels` ✅ | `workspace_id, channel_id` | `type`, `name`, `agent_id`, `connected`, `synced_at` | Tipo de canal (janela de 24h), alertas |

### Dados de conversa
| Tabela | Chave | Colunas principais | Uso |
|---|---|---|---|
| `inbound_events` ✅ | `id`; único `workspace_id, dedupe_key` | `event_type`, `payload jsonb`, `headers jsonb`, `received_at`, `status` (`pending`/`processing`/`processed`/`retry`/`failed`/`rejected`), `attempts`, `next_attempt_at`, `locked_until`, `processed_at`, `error`, `duplicates` | Webhook bruto, fila de normalização, reprocessamento |
| `contacts` ✅ | `workspace_id, contact_id` | `name`, `phone_e164`, `email`, `first_seen_at`, `last_seen_at` | 15 e todas |
| `chats` ✅ | `workspace_id, chat_id` | `context_id`, `agent_id`, `channel_id`, `contact_id`, `chat_type`, `is_synthetic`, `human_talk`, `finished`, `created_at`, `last_message_at`, `last_message_id`, `messages_synced_at`, `messages_sync_attempts`, `messages_sync_next_at`, `anonymized_at` | Base das análises; `messages_*` controlam a busca de mensagens e a espera entre tentativas |
| `messages` ✅ | `workspace_id, message_id` | `chat_id`, `role`, `text`, `message_type`, `media jsonb`, `sent_at`, `sequence`, `agent_id`, `human_user_id`, `has_error`, `notification_type` (`0015`: o que a notificação informa; automações 4 e 18), `from_ad`, `referral jsonb`, `source` (`webhook`/`api`) | Análises, 8 |
| `interactions` ✅ | `workspace_id, interaction_id` | `chat_id`, `agent_id`, `contact_id`, `channel_type`, `protocol`, `status`, `start_at`, `transfer_at`, `resolved_at`, `human_user_id`, `category_id`, `category_name`, `observation` | 4, 18 |
| `attendants` ✅ (`0015`) | `workspace_id, human_user_id` | `name`, `last_seen_at`. Pessoas da empresa que atendem; só para os indicadores por atendente (18). A retenção apaga quem não atende há 12 meses |
| `interaction_events` ✅ | `id`; único `workspace_id, dedupe_key` | `inbound_event_id`, `interaction_id` (pode ser nulo em `onTransfer`), `context_id`, `agent_id`, `channel_id`, `event_type`, `occurred_at`, `received_at`, `details jsonb` (sem contato) | 4, 18, ordem dos eventos |
| `sync_watermarks` ✅ | `workspace_id, resource` | `last_seen_at`, `last_run_at` | Sincronização incremental |
| `sync_locks` ✅ | `workspace_id, lock_name` | `locked_until` | Uma sincronização por cliente por vez |

### Identidade (15) — migração `0010`
| Tabela | Chave | Colunas principais |
|---|---|---|
| `identity_links` ✅ | `workspace_id, contact_id` | `person_id` (o mesmo para contatos da mesma pessoa), `method` (`single`/`exact_phone`/`exact_email`/`manual`), `linked_by`, `linked_at`, `evaluated_key` |
| `identity_reviews` ✅ | `id`; único por dupla de contatos | `contact_id`, `candidate_contact_id`, `reason` (`exact_phone`/`exact_email`/`similar_phone`/`similar_name`), `status` (`auto`/`pending`/`same`/`different`), `decided_by`, `decided_at`, `note` |
| `identity_link_changes` ✅ | `workspace_id, id` | `contact_id`, `person_before`, `person_after`, `method`, `changed_by`, `review_id`, `changed_at` |

Funções `identity_phone_key`, `identity_email_key` e `identity_name_key`: chaves de comparação. Excluir um contato exclui as linhas dele nas três tabelas.

### Comercial (1, 2, 8, 16)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `opportunities` ✅ (`0011`) | `workspace_id, id`; uma aberta por chat | `chat_id` (acompanha a troca da retenção), `status` (`open`/`won`/`lost`), `score`, `stage` (nula: sem interesse agora), `confidence`, `analyst_run_id`, `analyzed_at`, `last_customer_message_at`, `hot_at`, `alerted_stages`, `closed_by`, `closed_at`, `opened_at`. A pessoa vem de `identity_links`. As retomadas ficam em `recovery_attempts` |
| `opportunity_signals` ✅ (`0011`) | `workspace_id, id` | `opportunity_id`, `kind` (`product`/`urgency`/`budget`/`objection`/`deadline`/`closing`), `value`, `in_catalog` (produto da lista do cliente), `confidence`, `evidence_message_id`, `evidence_quote`, `analyst_run_id`. Os atuais são os da última análise |
| `opportunity_changes` ✅ (`0011`) | `workspace_id, id` | `opportunity_id`, `status`, `score`, `stage`, `changed_by` (`ai` ou o responsável), `analyst_run_id`, `changed_at` |
| `commercial_fields` ✅ (`0012`) | `workspace_id, opportunity_id, field` | `field` (`product`/`need`/`budget`/`deadline`/`objections`/`commitments`), `value` (nulo: apagado por pessoa ou pela retenção), `source` (`ai`/`human`), `confidence`, `evidence_message_id`, `evidence_quote`, `said_at`, `updated_by`, `updated_at`, `purged_at`. Valor da IA exige confiança e evidência |
| `commercial_field_changes` ✅ (`0012`) | `workspace_id, id` | `opportunity_id`, `field`, `value_before`, `value_after`, `source`, `changed_by`, `confidence`, `evidence_message_id`, `analyst_run_id`, `changed_at`, `purged_at` |
| `commercial_suggestions` ✅ (`0012`) | `workspace_id, id`; uma pendente por campo | `opportunity_id`, `field`, `value`, `confidence`, `evidence_message_id`, `evidence_quote`, `said_at`, `analyst_run_id`, `status` (`pending`/`accepted`/`rejected`/`superseded`), `decided_by`, `decided_at`, `created_at`, `purged_at` |
| `recovery_attempts` ✅ (`0013`) | `workspace_id, id`; um rascunho em andamento por oportunidade | `opportunity_id`, `job_id` (análise que escreve), `status` (`drafting`/`proposed`/`manual`/`shadow`/`waiting`/`stopped`/`failed`/`cancelled`), `reason` (mascarado), `message` (rascunho), `action_id` (só em `proposed`: aprovação e envio ficam em `external_actions`), `baseline_at` (última mensagem do cliente na hora da escolha), `created_at`, `purged_at` |
| `contact_opt_outs` ✅ (`0013`) | `workspace_id, id`; um ativo por conversa | `chat_id` (acompanha a troca da retenção), `source` (`customer`/`human`), `evidence_message_id`, `evidence_quote` (mascarado), `created_by` (`ai`, `rule` ou o responsável), `revoked_by`, `revoked_at`, `purged_at`. Vale para todas as conversas da pessoa |
| `chat_people` ✅ (visão, `0013`) | — | `person_key` de cada conversa: pessoa de `identity_links`; sem vínculo, o contato; sem contato, a conversa |
| ~~`contact_origins`~~ | — | Não criada (D-081): a origem é calculada de `messages.from_ad` e `messages.referral` da primeira conversa da pessoa |
| `crm_sync_states` | `workspace_id, adapter, entity, local_id` | `remote_id`, `last_hash`, `last_synced_at` |

### Casos e análises (4, 7, 18, 21)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `cases` ✅ (`0014`, `0017`) | `workspace_id, id`; único `workspace_id, case_type, subject_id`; churn: único `workspace_id, chat_id` enquanto ativo | `case_type` (`unresolved`, automação 4; `churn`, automação 21; a 18 não usa casos, D-078), `subject_type`/`subject_id` (atendimento; vazios em churn, que é da pessoa), `chat_id` (acompanha a troca da retenção), `status` (`open`/`in_progress`/`resolved`/`false_positive`; em churn também `lost` e `expired`), `last_signal_at` (só churn), `severity` (`low`/`medium`/`high`; churn não grava `low`), `signals text[]`, `topic`, `justification`, `evidence jsonb`, `repeats_subject_id` (atendimento anterior com o mesmo assunto), `analyst_run_id`, `alerted_at`, `decided_by`, `decided_at`, `created_at`, `updated_at`, `purged_at`. Automações 4 (D-076) e 21 (D-080) |
| `case_changes` ✅ (`0014`, `0017`) | `workspace_id, id` | `case_id`, `status`, `severity` (churn: o risco depois da mudança), `changed_by` (`ai`, `auto` quando vence, ou o responsável), `changed_at` |
| `voc_categories` ✅ (`0016`) | `workspace_id, category_id`; único `workspace_id, name_key` | `name`, `name_key` (sem acento nem maiúscula), `status` (`suggested`/`approved`/`rejected`/`merged`), `merged_into` (sempre uma aprovada), `decided_by`, `decided_at`, `created_at`, `updated_at`. Automação 7 (D-079) |
| `voc_items` ✅ (`0016`) | `workspace_id, id`; único `workspace_id, message_id, category_id, kind` | `chat_id` (acompanha a troca da retenção), `category_id` (a original: juntar não reescreve), `kind` (`complaint`/`difficulty`/`need`/`praise`), `summary` e `evidence_quote` (mascarados), `confidence`, `said_at`, `analyst_run_id`, `created_at`, `purged_at`. Visão `voc_mentions`: a categoria que vale hoje e a pessoa |
| ~~`interaction_metrics`~~ | — | Não criada (D-078): os indicadores da 18 são calculados das mensagens a cada execução |

### Créditos (14)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `credit_balance_snapshots` ✅ | `workspace_id, taken_at` | `credits`, `plan_status` |
| `daily_credit_usages` ✅ | `workspace_id, agent_id, day, model` | `credits`, `fetched_at` |

### Treinador (9, 10, 24)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `unanswered_questions` ✅ (`0019`) | `id`; único `workspace_id, event_id` | Uma linha por aviso `onLackKnowLedge`: `agent_id`, `event_id` (`inbound_events`; a conversa fica só lá), `question` (mascarada), `question_norm` (sem acento, caixa e pontuação), `asked_at`, `group_id`. Texto apagado após 12 meses (`purged_at`) |
| `question_groups` ✅ (`0019`) | `id`; único `workspace_id, id` | `agent_id`, `label` (a pergunta resumida; some com a última pergunta do grupo), `status` (`open`/`resolved`/`dismissed`), `decided_by`, `decided_at`, `reopened_at` (pede outra análise) |
| `knowledge_suggestions` ✅ (`0019`) | `id`; único `workspace_id, action_id` | O que cada análise ou pessoa propôs; vale a mais nova: `group_id`, `author` (`ai`/`person`), `cause`, `explanation`, `draft_text` (até 1.000), `sources jsonb` (`ref`, `title`, `quote`), `creates_training`, `action_id` (pedido em `external_actions`), `analyst_run_id`, `created_by` |
| `knowledge_sources` ✅ (`0019`) | `workspace_id, origin` | Quando cada fonte foi lida: `origin` (`agent:<id>` ou o endereço público cadastrado), `checked_at`, `texts`, `removed` |
| `knowledge_texts` ✅ (`0019`) | `workspace_id, origin, ref` | Trechos lidos: `kind`, `title`, `body`, `search` (palavras para a busca). Só configuração do agente e páginas públicas, sem dado de cliente; só a versão atual |
| `lab_tests` | `workspace_id, test_id, version` | `agent_id`, `question`, `expected`, `criteria jsonb`, `status` |
| `lab_runs` | `workspace_id, run_id` | `agent_id`, `agent_config_hash`, `started_at`, `finished_at` |
| `lab_results` | `workspace_id, run_id, test_id` | `answer`, `deterministic_pass`, `analyst_score`, `regression` |
| `agent_snapshots` ✅ (`0018`) | `workspace_id, agent_id` | Última verificação do agente: `items jsonb` (`id`, `type`, `label`, `text` do que a IA lê; sem endereço, cabeçalho ou parâmetro de intenção), `content_hash`, `coverage` (o que não foi lido), `removed`, `changed_at` (quando o texto mudou: dispara a análise), `checked_at`. Só a versão atual; agente apagado no GPT Maker fica sem os textos |
| `audit_recommendations` ✅ (`0018`) | `id`; único `workspace_id, agent_id, fingerprint` | `source` (`rule`/`ai`), `kind`, `priority`, `finding`, `recommendation`, `evidence jsonb`, `status` (`open`/`applied`/`dismissed`/`gone`), `decided_by`, `decided_at`, `reopened_at`, `closed_at`, `analyst_run_id`, `first_seen_at`, `last_seen_at` |

### Operação (todas)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `tenants.analysis_host` ✅ | — | Workspace que pode hospedar o analista de outros clientes (piloto: só o sandbox, seed `0003`) |
| `analysis_jobs` ✅ | `id`; único parcial `workspace_id, job_type, subject_type, subject_id` enquanto pendente | `subject_type` (`chat`/`interaction`; `agent` nas automações 24 e 9, `0018`; `question_group` na 9, `0019`), `covered_until` (última mensagem coberta; no agente, a versão dos textos), `due_at`, `status` (`pending`/`running`/`done`/`failed`/`skipped`), `attempts`, `locked_until`, `last_error`, `result_run_id`, `consumed_at` (o resultado já foi aproveitado pela automação, na mesma transação do efeito) |
| `analyst_runs` ✅ | `id`; único `workspace_id, context_id` | `workspace_id`, `job_id`, `task`, `prompt_version`, `model`, `analysis_workspace_id`, `analyst_agent_id`, `context_id`, `attempt`, `latency_ms`, `success`, `valid`, `output jsonb` (trechos de evidência mascarados; pode conter dados pessoais da análise → retenção de 12 meses, purga no 2.7), `dropped_items`, `error`, `created_at`. Créditos por chamada: a resposta documentada da conversa não traz consumo (medido pela automação 14) |
| `external_actions` ✅ | `id`; único `workspace_id, idempotency_key` | `action_type` (`alert`/`send_message`/`create_training`/`crm_write`), `source`, `payload` (`method`, `path`, `body`: o pedido exato), `payload_hash` (sha256; os 8 primeiros são o código de conferência da aprovação), `summary` (mascarado), `requires_approval` (só alerta dispensa), `status` (`pending_approval`/`approved`/`executing`/`executed`/`failed`/`rejected`/`expired`/`uncertain`/`suppressed`/`cancelled`), `cancel_if_customer_after` (só `send_message`: não enviar se o cliente escreveu depois, D-075), `approved_by` (`policy:alert` ou a pessoa), `approved_at`, `decision_note`, `attempts`, `locked_until`, `executed_at`, `result` (resumido, sem dados pessoais), `error` (mascarado), `expires_at` | Toda escrita externa (D-047, D-056); `payload` tem telefone e texto → retenção de 12 meses (2.7) |
| `tenant_configs.config.alerts` | — | `provider` (`gptmaker`), `channel_id`, `recipients`, `shadow_recipients` (telefones; modo sombra), `max_per_hour` (padrão 20) | Destinatários e limites de alerta por cliente; telefones só no banco, nunca no repositório |
| `maintenance_runs` ✅ | `id` | `task` (`retention`), `scope` (`all` ou workspace de teste), `months`, `counts jsonb` (por tabela), `more`, `ran_at` | Auditoria da retenção (LGPD), só contagens; tabela técnica global, sem `workspace_id` |
| `processing_failures` ✅ | `id` | `workspace_id`, `workflow`, `node`, `error_class` (`transient`/`permanent`), `error`, `input_ref`, `created_at`, `reprocessed_at` |

## Fora do modelo
Nada de pagamentos, assinaturas ou anúncios (Stripe e plataformas de anúncio fora da v1).

✅ = criada pelas migrações `0001_core_base` e `0002_conversations` (2026-12-18). Conversas não têm chave estrangeira entre si (eventos fora de ordem); `chats.is_synthetic` = `context_id` começa com `gptm-` ou agente com papel `analyst`/`lab`. `schema_migrations` é a tabela do executor de migrações.
