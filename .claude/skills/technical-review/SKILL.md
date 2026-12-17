---
name: technical-review
description: Checklist de revisão técnica de workflows, SQL, scripts, dados, segurança, escopo e documentação antes de commit, merge ou mudança de status de uma automação GPTM.
---

# Revisão técnica

Rode este checklist sobre o diff (`git diff main...HEAD`) e sobre os workflows exportados. Para workflows, delegue também ao subagente `workflow-reviewer`.

## Escopo
- [ ] Toda mudança serve a uma das 13 automações ou a um componente compartilhado delas.
- [ ] Nenhuma responsabilidade foi movida entre módulos; o Atendente só tem a automação 4.
- [ ] Ideias extras foram para "Sugestões opcionais", não para o código.

## Segurança
- [ ] Nenhum segredo no diff (`git diff --cached | grep -iE "token|secret|password|bearer|apikey"`).
- [ ] Webhooks validam segredo e payload; nenhuma escrita externa sem fila de aprovação.
- [ ] Logs e fixtures sem dados pessoais reais.
- [ ] Consultas filtram por `workspace_id`.

## Engenharia
- [ ] Idempotência: chave única ou checagem antes de efeito externo.
- [ ] Erros tratados, registrados e reprocessáveis; sem retry em escrita não idempotente.
- [ ] Configurações de negócio vêm do banco, não fixas.
- [ ] Sem dependência ou serviço novo sem decisão registrada.

## Dados
- [ ] Migração versionada e reversível; finalidade registrada no `DATA_MODEL.md`.
- [ ] Tipos e fusos corretos (`timestamptz`).
- [ ] Histórico de alterações em dados comerciais.

## IA
- [ ] Schema, `confidence` e `evidence` presentes e validados.
- [ ] Avaliação da skill `ai-quality-assurance` executada após mudança de prompt/modelo.

## Testes e documentação
- [ ] Cenários da skill `integration-testing` executados, com evidências.
- [ ] `PROJECT_STATUS.md`, `CHANGELOG.md` e catálogos atualizados.
- [ ] Status da automação reflete o que foi testado, não o que foi construído.

Resultado: listar achados por severidade (bloqueante / importante / menor). Bloqueantes impedem o merge.
