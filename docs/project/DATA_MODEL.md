# Modelo de dados

Status: **proposta da Fase 1 (2026-12-18), aguardando aprovação**. As migrações em `db/migrations/` são criadas na Fase 2, por incremento, somente com as tabelas que o incremento usa.

## Regras gerais
- Banco `gptm_intel` (PostgreSQL 18), papel próprio, separado do banco do n8n.
- Toda tabela de negócio tem `workspace_id text NOT NULL` e chave primária que o inclui.
- IDs do GPT Maker são `text` (formatos variam: confirmado por teste). IDs internos `uuid`.
- Datas `timestamptz` em UTC (a API devolve epoch em ms; conversão na normalização).
- Chaves únicas garantem idempotência; gravações usam `INSERT … ON CONFLICT`.
- Nomes em inglês, `snake_case`.
- Retenção: `message.text` e `inbound_event.payload` apagados após 12 meses; agregados ficam.

## Tabelas

### Cadastro e configuração
| Tabela | Chave | Colunas principais | Uso |
|---|---|---|---|
| `tenant` | `workspace_id` | `name`, `status`, `webhook_secret_hash`, `created_at` | Cliente = workspace |
| `tenant_config` | `workspace_id, version` | `config jsonb` (validado), `active`, `created_by`, `created_at` | Regras, limites, produtos, telefones de alerta, planilha, adaptador de CRM, modo sombra, workspace do analista |
| `agent` | `workspace_id, agent_id` | `name`, `type`, `model`, `role` (`analyzed`/`analyst`/`lab`/`ignored`), `active`, `synced_at` | Validação de eventos, 24 |
| `channel` | `workspace_id, channel_id` | `type`, `name`, `agent_id`, `connected`, `synced_at` | Tipo de canal (janela de 24h), alertas |

### Dados de conversa
| Tabela | Chave | Colunas principais | Uso |
|---|---|---|---|
| `inbound_event` | `id`; único `dedupe_key` | `workspace_id`, `event_type`, `payload jsonb`, `received_at`, `status`, `error` | Webhook bruto, reprocessamento |
| `contact` | `workspace_id, contact_id` | `name`, `phone_e164`, `email`, `first_seen_at`, `last_seen_at` | 15 e todas |
| `chat` | `workspace_id, chat_id` | `context_id`, `agent_id`, `channel_id`, `contact_id`, `type`, `is_synthetic`, `created_at`, `last_message_at` | Base das análises |
| `message` | `workspace_id, message_id` | `chat_id`, `role`, `text`, `type`, `media jsonb`, `sent_at`, `sequence`, `human_user_id`, `from_ad`, `referral jsonb`, `source` (`webhook`/`api`) | Análises, 8 |
| `interaction` | `workspace_id, interaction_id` | `chat_id`, `agent_id`, `contact_id`, `protocol`, `status`, `start_at`, `transfer_at`, `resolved_at`, `human_user_id`, `category`, `observation` | 4, 18 |
| `interaction_event` | `id`; único `dedupe_key` | `workspace_id`, `interaction_id` (pode ser nulo em `onTransfer`), `context_id`, `event_type`, `occurred_at` | 18, ordem dos eventos |
| `sync_watermark` | `workspace_id, resource` | `last_seen_at`, `last_run_at` | Sincronização incremental |

### Identidade (15)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `person` | `workspace_id, person_id` | `created_at` |
| `identity_link` | `workspace_id, person_id, contact_id` | `method` (`exact_phone`/`exact_email`/`manual`), `status` (`active`/`reverted`), `created_by`, `created_at`, `reverted_at` |
| `identity_review` | `workspace_id, review_id` | `contact_id`, `candidate_person_id`, `reason`, `status`, `decided_by`, `decided_at` |

### Comercial (1, 2, 8, 16)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `opportunity` | `workspace_id, opportunity_id` | `person_id`, `chat_id`, `score`, `stage`, `status` (`open`/`stalled`/`won`/`lost`), `last_customer_message_at`, `recovery_attempts`, `last_recovery_at`, `opted_out`, `updated_at` |
| `opportunity_signal` | `workspace_id, signal_id` | `opportunity_id`, `kind`, `value`, `confidence`, `evidence_message_id`, `evidence_quote`, `analyst_run_id` |
| `opportunity_history` | `workspace_id, history_id` | `opportunity_id`, `score`, `stage`, `changed_at`, `analyst_run_id` |
| `commercial_field` | `workspace_id, opportunity_id, field` | `value`, `source` (`ai`/`human`), `confidence`, `evidence_message_id`, `updated_at` |
| `commercial_field_history` | `workspace_id, history_id` | `opportunity_id`, `field`, `before`, `after`, `origin`, `evidence_message_id`, `changed_at` |
| `commercial_suggestion` | `workspace_id, suggestion_id` | `opportunity_id`, `field`, `value`, `confidence`, `status` |
| `contact_origin` | `workspace_id, contact_id` | `source` (`ad`/`referral`/`channel`/`agent`/`unknown`), `detail jsonb`, `first_seen_at` |
| `crm_sync` | `workspace_id, adapter, entity, local_id` | `remote_id`, `last_hash`, `last_synced_at` |

### Casos e análises (4, 7, 18, 21)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `case_record` | `workspace_id, case_id`; único `workspace_id, case_type, subject_id` | `case_type` (`unresolved`/`churn`/`bottleneck`), `subject_type`, `subject_id`, `severity`, `justification`, `evidence jsonb`, `status` (`open`/`in_progress`/`resolved`/`false_positive`), `created_at`, `updated_at` |
| `voc_category` | `workspace_id, category_id` | `name`, `status` (`approved`/`suggested`/`rejected`) |
| `voc_item` | `workspace_id, message_id, category_id` | `polarity`, `evidence_quote`, `confidence`, `analyst_run_id` |
| `interaction_metric` | `workspace_id, interaction_id` | `time_to_start_s`, `time_transfer_to_human_s`, `duration_s`, `transfer_count`, `computed_at` |

### Créditos (14)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `credit_balance_snapshot` | `workspace_id, taken_at` | `credits`, `plan_status` |
| `credit_usage_daily` | `workspace_id, agent_id, day, model` | `credits`, `fetched_at` |

### Treinador (9, 10, 24)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `unanswered_question` | `workspace_id, question_id`; único `dedupe_key` | `agent_id`, `context_id`, `question`, `asked_at`, `cluster_id` |
| `question_cluster` | `workspace_id, cluster_id` | `label`, `cause`, `size`, `updated_at` |
| `knowledge_suggestion` | `workspace_id, suggestion_id` | `cluster_id`, `agent_id`, `draft_text`, `sources jsonb`, `status`, `training_id` |
| `lab_test` | `workspace_id, test_id, version` | `agent_id`, `question`, `expected`, `criteria jsonb`, `status` |
| `lab_run` | `workspace_id, run_id` | `agent_id`, `agent_config_hash`, `started_at`, `finished_at` |
| `lab_result` | `workspace_id, run_id, test_id` | `answer`, `deterministic_pass`, `analyst_score`, `regression` |
| `audit_recommendation` | `workspace_id, recommendation_id` | `agent_id`, `run_at`, `kind`, `priority`, `finding`, `evidence jsonb`, `recommendation`, `status` |

### Operação (todas)
| Tabela | Chave | Colunas principais |
|---|---|---|
| `analysis_job` | `id`; único parcial `workspace_id, job_type, subject_id` enquanto pendente | `due_at`, `status` (`pending`/`running`/`done`/`failed`), `attempts`, `last_error` |
| `analyst_run` | `id` | `workspace_id`, `job_id`, `task`, `prompt_version`, `model`, `context_id`, `latency_ms`, `credits`, `success`, `valid`, `output jsonb`, `error`, `created_at` |
| `external_action` | `id`; único `idempotency_key` | `workspace_id`, `action_type` (`alert`/`send_message`/`create_training`/`crm_write`), `payload jsonb`, `status` (`pending_approval`/`approved`/`executed`/`failed`/`rejected`), `approved_by`, `approved_at`, `executed_at`, `result jsonb` |
| `processing_failure` | `id` | `workspace_id`, `workflow`, `node`, `error_class` (`transient`/`permanent`), `error`, `input_ref`, `created_at`, `reprocessed_at` |

## Fora do modelo
Nada de pagamentos, assinaturas ou anúncios (Stripe e plataformas de anúncio fora da v1).
