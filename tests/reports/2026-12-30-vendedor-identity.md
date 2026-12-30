# Automação 15 — identidade única do cliente

Data: 2026-12-30. Tipo: mock (lógica), integração local (banco descartável) e n8n local com Google falso. Dados fictícios. **Nada ativado; nenhuma chamada ao Google real nem ao GPT Maker.**

| Critério | Teste | Resultado |
|---|---|---|
| Telefone ou e-mail idêntico vincula; e-mail com maiúsculas também | unitário, banco, n8n | Passou |
| Telefone com e sem o 9 ou o DDI, e nome parecido: só dúvida | unitário, banco, n8n | Passou |
| Mesmo nome com telefones diferentes não vincula | banco | Passou |
| Decisão une, separa e pode ser trocada; contradição é recusada | unitário, banco, n8n | Passou |
| Separados por uma pessoa não são juntados de novo | unitário, banco | Passou |
| Linha adulterada recusada e restaurada | unitário, n8n | Passou |
| Repetir a execução ou o mesmo plano não muda nada | unitário, banco, n8n | Passou |
| Clientes diferentes com os mesmos dados não se misturam | banco, n8n | Passou |
| Conversa sintética fica de fora; dado alterado é reavaliado; contato anonimizado mantém o vínculo sem resumo dos dados antigos | banco | Passou |
| Planilha inválida: vincula e registra a falha | n8n | Passou |

- Unitários: 17/17 (146/146 no total). Banco: 11/11. n8n `gptmTestIdent01`: 10/10 (execução 4203).
- Regressão depois da aba nova em `sheets.js`: `gptmTestPlanil01` 8/8, `gptmTestCredit01` 8/8 e as outras 8 suítes de banco.
- Oito alterações propositais na lógica: todas detectadas. Uma nona mostrou um parâmetro sem efeito, que foi removido.
- Volume: com 50 mil contatos e 500 a avaliar, a consulta levou 7,7 s, com outros testes rodando ao mesmo tempo.
- Sandbox real, só leitura: 2 contatos a avaliar, nenhuma coincidência.

Problemas corrigidos: chave de `identity_link_changes` sem o cliente (regra do projeto); exclusão de contato impedida pelas tabelas novas (agora leva os vínculos junto); mensagem de falha do banco que se perdia no node Postgres.

Primeiro disparo agendado (depois de ativado, com autorização): 16:47 UTC, sem falha.

Ainda não verificado: aba "Identidade" no Google real, e-mail vindo da API (nenhum contato do sandbox tem e-mail) e casos reais de clientes (workspace do piloto).
