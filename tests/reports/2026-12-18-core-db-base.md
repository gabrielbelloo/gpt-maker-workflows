# Teste — incremento 2.1: banco base do CORE

Data: 2026-12-18 · Tipo: **integração local** (Postgres 18.3 de desenvolvimento, stack `n8n-waha-local`) · Dados: cadastro do sandbox (sem dados pessoais) e IDs fictícios.

## Critério
- Migração `0001_core_base` aplica, reverte e reaplica; reaplicar sem pendências não faz nada.
- Arquivo de migração alterado depois de aplicado bloqueia novas aplicações.
- Restrições garantem campos obrigatórios, uma configuração ativa por cliente, sem duplicidade e isolamento entre workspaces.
- Cadastro do sandbox é idempotente.
- Backup gerado fora do repositório e restaurado num banco temporário com contagens iguais à origem.

## Execução
| Teste | Esperado | Obtido |
|---|---|---|
| `python -I tests/db/test_core_base.py` (14 testes, bancos descartáveis `gptm_intel_test` e `gptm_intel_test_down`) | Todos passam; bancos descartáveis removidos | 14/14 ok em 17,7 s; bancos removidos |
| `db/migrate.py up` + `db/seed.py 0001_sandbox_tenant.sql` no `gptm_intel` | Migração aplicada; 1 cliente, 1 configuração ativa, analista com `role = analyst` | Conforme esperado |
| `db/backup.py backup` | Arquivo `.dump` em `../n8n-waha-local-backups/gptm_intel/` | `gptm_intel_20261218T133231Z.dump` (14 570 bytes) |
| `db/backup.py restore-test` | 7 tabelas com contagens iguais; banco temporário apagado | 7/7 iguais; banco apagado |

Cenários cobertos (regra de testes): caminho feliz, dados incompletos (configuração sem chaves, tipo inválido, classe de erro inválida), duplicidade (agente repetido, duas configurações ativas), reprocessamento (seed e `up` repetidos), isolamento entre workspaces (agente de cliente não cadastrado rejeitado; mesmo `agent_id` em dois clientes sem conflito). Fora de ordem: não se aplica a este incremento.

## Problemas e correções
- Saída com acentos quebrados no console do Windows (cp1252) → `db/pg.py` força UTF-8 em stdout/stderr.
- Nomes de tabela no singular no `DATA_MODEL.md` contrariavam a regra de SQL (plural) → documento corrigido antes da migração.

## Pendente
- Agendamento diário do backup (tarefa agendada do Windows) — exige autorização do usuário por ser configuração persistente fora do repositório.
