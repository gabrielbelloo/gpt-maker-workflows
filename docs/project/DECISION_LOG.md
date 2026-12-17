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

## Sugestões opcionais (fora do escopo — não implementar)
_Nenhuma registrada._
