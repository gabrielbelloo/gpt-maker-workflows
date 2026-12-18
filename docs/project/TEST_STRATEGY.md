# Estratégia de testes

Status: critérios gerais confirmados; cenários por automação serão detalhados na Fase 1.
Procedimentos: skills `integration-testing` e `ai-quality-assurance`. Regras: `.claude/rules/testing.md`.

## Tipos de teste
| Tipo | Uso |
|---|---|
| Mock | Lógica isolada sem serviços externos |
| Fixture | Payloads/respostas reais anonimizados em `tests/fixtures/` |
| Integração real (leitura) | `GET` na API do GPT Maker |
| Homologação | Fluxo completo em modo sombra, com dados reais, sem ações externas |

## Cenários obrigatórios por automação
Caminho feliz · dados incompletos/nulos · evento duplicado (inclusive concorrente) · fora de ordem · reprocessamento · isolamento entre workspaces · falha da API · saída de IA inválida (quando houver IA).

## Critério para produção (decidido no Grill R4-Q8)
1. Testes próprios executados e aprovados, com evidências.
2. Concordância ≥ 80% com ~50 casos rotulados pelo usuário (exceto automação 14).
3. 2 semanas em modo sombra (alertas só para o usuário, sem ação externa).
4. Aprovação expressa do usuário.

## Critérios de aceite individuais (prompt mestre 12.1 + Grill)
| Nº | Critério |
|---|---|
| 1 | Intenção identificada de forma consistente, estruturada, com evidência; nota/etapa coerentes com rótulos |
| 2 | Oportunidades paradas identificadas pela regra (≥50, 3 dias); ações só após aprovação; sem duplicidade de envio; limite de 2 tentativas respeitado |
| 15 | Nenhum vínculo automático fora de telefone/e-mail idênticos; vínculos reversíveis |
| 16 | Campos humanos preservados; limiar 0,8 respeitado; histórico completo |
| 4 | Casos não resolvidos fundamentados; status acompanhável; falsos positivos medidos |
| 7 | Itens rastreáveis à mensagem; categorias aprovadas |
| 8 | Origem só de dados reais; "desconhecida" quando ausente; resultado só por marcação humana |
| 14 | Valores conferem com a API; cálculos reproduzíveis |
| 18 | Indicadores calculados de eventos correlacionados; limites p90 reproduzíveis |
| 21 | Classificação com justificativa e sinais citados |
| 9 | Sugestões com fonte; nada criado sem aprovação |
| 10 | Execução reproduzível; regressões detectadas entre versões |
| 24 | Recomendações fundamentadas; nenhuma mudança aplicada |

## Evidências
| Data | Teste | Tipo | Resultado | Evidência |
|---|---|---|---|---|
| 2026-12-18 | PoC analista — benchmark de modelos | Integração real (fictício) | 15 modelos, 26 casos; `GPT_6_LUNA` 100% | `tests/reports/2026-12-18-analyst-model-benchmark.md` |
