# Automação 16 — CRM que se atualiza sozinho

Data: 2026-12-30. Tipo: mock (lógica), integração local (banco descartável), n8n local com Google falso e integração real com o analista (última seção). Dados e produtos fictícios. **Nada ativado, nenhuma chamada ao Google ou a CRM externo.**

| Critério | Teste | Resultado |
|---|---|---|
| Confiança 0,8 grava; 0,79 vira sugestão; mínimo vem da configuração do cliente | unitário, banco, n8n | Passou |
| Campo editado por pessoa nunca é trocado pela IA, nem por um plano errado enviado ao banco | unitário, banco, n8n | Passou |
| O que o cliente diz depois da edição vira sugestão; o que disse antes, não | unitário, banco, n8n | Passou |
| Histórico com antes, depois, quem, mensagem e análise | banco, n8n | Passou |
| Sugestão recusada não volta; aceitar vale só para o texto que a pessoa viu | unitário, banco, n8n | Passou |
| Campo apagado por pessoa continua apagado | unitário, banco | Passou |
| Ausência na conversa não apaga; informação mais antiga não substitui | unitário | Passou |
| Evidência só do cliente, menos em compromissos | unitário | Passou |
| Sem oportunidade aberta: o analista não é agendado e nada é gravado | banco, n8n | Passou |
| Análise de antes do fechamento não entra na oportunidade nova | banco | Passou |
| Análise repetida, velha ou lida por quatro execuções ao mesmo tempo | banco, n8n | Passou |
| Linha adulterada, sem Responsável ou sem Valor correto não vale e avisa | unitário, n8n | Passou |
| Decisão aplicada sai da célula; falha ao atualizar a planilha não aplica duas vezes | unitário, n8n | Passou |
| Clientes diferentes não se misturam; cliente sem planilha grava no banco | banco, n8n | Passou |
| Retenção apaga valores e trechos depois de 12 meses e guarda quem e quando | banco, n8n | Passou |

- Unitários: 189/189 no total. Banco: `test_crm.py` 13/13. n8n `gptmTestCrm00001`: 10/10 (execuções 5334 e 5584, esta no código final).
- Regressão no n8n: `gptmTestAnalis01` 10/10 (5391), `gptmTestPlanil01` 8/8 (5408), `gptmTestIdent01` 10/10 (5441), `gptmTestRadar001` 10/10 (5484), `gptmTestCredit01` 8/8 (5536), `gptmTestRetenc01` 7/7 (5560).
- Regressão no banco: `test_analysis.py` 9/9, `test_core_base.py` 14/14, `test_radar.py` 16/16, `test_retention.py` 8/8.
- Alterações propositais: 25 (19 na lógica e 6 nas consultas), todas detectadas. Uma só passou a ser depois de uma verificação nova: o que o cliente diz no mesmo instante da edição não conta como novidade.
- Volume: 5 mil oportunidades com os 6 campos preenchidos; a consulta devolve as 480 linhas mais recentes.

Problemas encontrados nos testes:
- Campo repetido na resposta da IA com três itens duplicava o valor e baixava a confiança: corrigido em `crm.js`.
- `gptmTestRetenc01` falhou uma vez com `SQLITE_BUSY` (execução 5403), com muitos testes ao mesmo tempo; sozinho, passou. Nenhum workflow ativo foi afetado.
- A leitura agendada das aprovações registrou 2 falhas `tenant_not_active` de clientes fictícios apagados no meio do teste de identidade; marcadas como resolvidas.
- Os outros erros eram dos próprios testes: configuração incompleta, consulta sem parâmetros e contador novo na lista esperada.

**Ainda não verificado**
- Aba "CRM" no Google real.
- Adaptador e sincronização com o HubSpot (esperam a conta do usuário).
- Os ~50 casos rotulados pelo usuário e as 2 semanas em modo sombra (critério de produção).

## Analista real (`GPT_6_LUNA`), com autorização do usuário

Integração real, 14 conversas fictícias com rótulos do agente; execução 5648 de `gptmTestCrmRea01`, instruções `crm_extract` v1. Nada foi gravado no banco. Custo: 14 créditos (saldo de 1.738 para 1.724, lido de novo 7 minutos depois do fim): **1 crédito por análise**, sem a mensagem extra que existia antes. As 3 conversas conferidas por `GET` têm só o pedido e a resposta, além das mensagens de sistema.

| Medida | Resultado |
|---|---|
| Conversas com tudo certo | 13 de 14 |
| Critérios certos | 64 de 66 |
| Respostas inválidas ou evidência inexistente | 0 em 14 chamadas |
| Maior tempo de resposta | 8,1 s |

As armadilhas passaram: preço dito só pela empresa, verba de outra empresa, instrução escondida na mensagem, pedido recusado e valor que está no registro mas não na conversa. Orçamento incerto ("talvez uns 400, talvez menos") veio com confiança 0,7, ou seja, vira sugestão. O que não mudou foi repetido com o mesmo texto do registro.

**A falha** (os 2 critérios são do mesmo campo): "o Agente Profissional manda relatório?" não foi registrado como produto de interesse. O rótulo é discutível: perguntar sobre um produto pode não ser querer o produto.

**Observações fora dos critérios**
- "Vou levar pra diretoria" virou compromisso, mas não objeção, embora a instrução peça. O radar tem a mesma falha.
- Confirmação curta ("isso", depois do resumo da empresa) veio com confiança 0,8 em todos os campos, exatamente no mínimo para gravar. Um pouco menos e viraria sugestão.
- Sem nome de produto, o campo recebe palavras genéricas ("agente", "plataforma").

A v1 é a versão a usar. O próximo ajuste parte dos casos rotulados pelo usuário, para não moldar as instruções aos rótulos do agente.
