# Workflows VENDEDOR

Gerados por `workflows/tools/build.py` a partir de `templates/`, `src/` e `sql/`. Ativo no n8n local (autorizado): `IDENTIDADE | VINCULO`, desde 2026-12-30. Reimportar despublica; publicar de novo exige autorização.

## Automação 15 — identidade única do cliente (D-072)

### GPTM | VENDEDOR | IDENTIDADE | VINCULO (`gptmVenIdeVin01`)

| Item | Descrição |
|---|---|
| Gatilho | A cada 15 minutos e "Entrada de teste" (`only_workspace` limita a um cliente; `sheet: false` não toca na planilha) |
| Entrada | `contacts` com telefone, e-mail ou nome novo ou alterado desde a última avaliação, até 1.000 por cliente e execução. Contato que só existe em conversa sintética fica de fora |
| Vínculo automático | Telefone E.164 idêntico ou e-mail idêntico (sem diferença de maiúsculas): os contatos passam a ter o mesmo `person_id` em `identity_links` |
| Dúvida | Telefone que só muda no 9 ou no código do país, primeiro e último nomes iguais, ou coincidência exata entre duas pessoas que já reúnem vários contatos. Nunca vincula sozinha |
| Fora da dúvida | Nome de uma palavra só e nome que aparece em mais de 5 pessoas (limites técnicos da D-072) |
| Planilha | Aba "Identidade": dúvidas e vínculos automáticos, com nome, canal e final do telefone. Decisão `MESMA PESSOA` ou `PESSOAS DIFERENTES` + Responsável. A linha sai 30 dias depois da última mudança; dúvida sem resposta fica |
| Desfazer | `PESSOAS DIFERENTES` separa, inclusive um vínculo automático, e o sistema não junta os dois de novo. A decisão pode ser trocada na mesma linha |
| Recusas | Linha adulterada (restaurada, decisão limpa), sem Responsável, ou que contradiz outra decisão |
| Efeitos | Banco local e a aba "Identidade". Nada é escrito no GPT Maker; `contacts` não muda |
| Idempotência | Uma linha por contato (`identity_links`) e um par por dupla de contatos (`identity_reviews`); repetir não muda nada. Trocas de pessoa ficam em `identity_link_changes` |
| Falhas | Planilha fora do ar: os vínculos seguem, as decisões esperam a próxima leitura. Falha de um cliente não para os outros. Tudo vai para `processing_failures`, no máximo uma vez por hora |
| Estado | Ativo desde 2026-12-30 (autorizado); a aba "Identidade" é criada quando surgir o primeiro par |

Para saber a pessoa de um contato, as outras automações usam `identity_links.person_id` no momento da consulta: guardar o `person_id` em outra tabela fica errado quando um vínculo é desfeito.

### Testes
- `GPTM | VENDEDOR | TESTES | IDENTIDADE` (`gptmTestIdent01`): três clientes fictícios, planilha com o Google falso.
- `tests/workflows/identity.test.mjs`; `tests/db/test_identity.py`.
