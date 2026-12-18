# Decisões do Grill Me

Entrevista conduzida com a skill `grilling` (via `grill-me`, Matt Pocock, commit `0cf239c`) em 2026-12-16.
Resumo final **confirmado pelo usuário** em 2026-12-16. "Sim" = recomendação aceita.

## Rodada 1 — fundações

| # | Tema | Resposta / decisão |
|---|---|---|
| Q1 | Modelo de uso | Interno (revisto na rodada 2/3: pronto para clientes-chave) |
| Q2 | n8n | n8n local em Docker, stack `n8n-waha-local` |
| Q3 | Banco | PostgreSQL dedicado ao projeto |
| Q4 | CRM | Integração genérica, capaz de atender CRMs diferentes |
| Q5 | GPT Maker | Há token da API; créditos ilimitados |
| Q6 | Provedor de IA | Usar o próprio GPT Maker se possível; senão Gemini gratuito |
| Q7 | Saídas | Mensagens + Google Sheets |
| Q8 | Autonomia | IA grava no banco do projeto; escrita externa exige aprovação |
| Q9 | Histórico | Importar ~90 dias pela API e seguir por webhooks |
| Q10 | Retenção | Mensagens 12 meses; agregados sem prazo |
| Q11 | Ordem | (respondida na rodada 2) |

## Rodada 2 — ambiente e regras gerais

| # | Tema | Decisão |
|---|---|---|
| Q1 | IA | GPT Maker como provedor via agentes analistas dedicados; PoC autorizada (1 agente de teste, ~20 chamadas fictícias). Gemini gratuito descartado (termos proíbem dados pessoais) |
| Q2 | Token | Usuário coloca `GPTMAKER_API_TOKEN` em `.env` (ignorado pelo git); agente faz só leituras |
| Q3 | Stack | Autorizado: Postgres da stack na porta 5434, versão do n8n fixada (escolha submetida ao usuário), WAHA com API key e portas só em 127.0.0.1 — em branch do repo `n8n-waha-local` |
| Q4 | Banco | Banco `gptm_intel` + usuário próprio no Postgres da stack |
| Q5 | Túnel | Cloudflare Tunnel (nomeado se houver domínio); hospedagem de produção decidida antes da fase 8 |
| Q6 | Webhooks | Segredo na URL + validação de payload + conferência na API |
| Q7 | CRM | Não há CRM em uso |
| Q8 | Alertas | Enviar pelo canal conectado ao GPT Maker se possível; senão WAHA |
| Q9 | Negócio | Usuário trabalha no GPT Maker; automações podem ser oferecidas a clientes-chave; regras podem mudar |
| Q10 | Identidade (15) | Telefone/e-mail idênticos vinculam; demais → revisão; vínculo reversível |
| Q11 | Créditos (14) | Consumo por agente/modelo/dia, anomalia > 2× mediana 14 dias, relatório semanal, projeção só com saldo finito |
| Q12 | Ordem | Ordem do prompt, com automação 14 logo após a infraestrutura |

## Rodada 3 — contexto e automações de atendimento/estratégia/treinador

| # | Tema | Decisão |
|---|---|---|
| Q1 | Contexto | Agentes podem ser do GPT Maker ou de outras empresas em casos específicos |
| Q2 | Multi-cliente | Cliente = workspace; regras/limites/CRM/canal/responsáveis em configuração; piloto com um cliente |
| Q3 | Assinaturas | Existe Stripe, sem acesso → churn e conversão só com conversas |
| Q4 | CRM | Registro canônico no Postgres + adaptadores; HubSpot gratuito como referência de homologação |
| Q5 | Canal de alertas | Canal WhatsApp não oficial `GPTM \| ALERTAS` no GPT Maker, sem agente, número dedicado (`start-conversation`); WAHA como alternativa |
| Q6 | Não resolvido (4) | Gatilho fim de atendimento; sinais (a)–(e); severidade + justificativa |
| Q7 | Encaminhamento (4) | Graves → WhatsApp; todos → planilha com status; resumo semanal |
| Q8 | Gargalos (18) | Indicadores de tempo/transferência/fila; alerta > p90 de 4 semanas |
| Q9 | VoC (7) | Categorias iniciais + emergentes aprovadas; rastreável; relatório semanal |
| Q10 | Conhecimento (9) | Fontes: treinamentos, gptmaker.ai, developer docs, central de ajuda; fluxo com aprovação |
| Q11 | Laboratório (10) | Agentes reais, `contextId` `gptm-lab-*`, avaliação determinística + analista, semanal e após mudanças |
| Q12 | Auditor (24) | Semanal, todos os agentes, recomendações na planilha, nunca aplica |
| Q13 | Frequência | Evento: 1, 15, 16, 4 · Diário: 2, 7, 8, 14, 18, 21 · Semanal: 9, 10, 24 |

## Rodada 4 — Vendedor, conversão e operação

| # | Tema | Decisão |
|---|---|---|
| Q1 | Radar (1) | Nota 0–100 + etapa + sinais com evidência; ≥70 quente → planilha + alerta; configurável por cliente |
| Q2 | Recuperador (2) | Parada = nota ≥50 e 3 dias sem mensagem; IA escreve, usuário aprova, envio pelo chat; máx. 2 tentativas/7 dias; janela 24h → manual |
| Q3 | CRM automático (16) | Campos definidos; não sobrescreve humano; ≥0,8 substitui; histórico; HubSpot sandbox automático; produção com aprovação |
| Q4 | Conversão | Ganho/perdido marcado por humano; IA só sugere |
| Q5 | Origem (8) | Só campos de webhook na v1; plataformas de anúncio **não informadas** (pendente) |
| Q6 | Churn (21) | Seis sinais; baixo/médio/alto; alto → alerta + fila; retenção humana |
| Q7 | Responsáveis | Piloto: tudo para o usuário; depois responsável por módulo na configuração |
| Q8 | Produção | Testes + ≥80% em ~50 rotulados (exceto 14) + 2 semanas sombra + aprovação |
| Q9 | Convenções | Docs pt-BR; código/banco inglês `snake_case`; padrão de nomes de workflow |
| Q10 | Git | Branch `setup/context-files`; o agente faz commit, push, testes, validação e merge |

## Fatos pendentes ao fim da entrevista (dependem do token)
1. Agentes e tipos de canal do piloto (impacto: janela de 24h na automação 2).
2. Webhooks já configurados nos agentes (impacto: uma URL por evento pode exigir repasse).
3. Saldo de créditos e volume de conversas (impacto: automação 14 e necessidade de fila/Redis).

Qualquer um desses fatos que contradiga uma decisão acima reabre a decisão com o usuário.

### Resultado da leitura (2026-12-17)
1. Um único workspace (`Meu Workspace`), status **TRIAL**, 608 créditos; 1 agente (`Carlito`, tipo SALE, modelo DEEPSEEK_V4_FLASH); canais WHATSAPP (não oficial, sem agente, desconectado), Z_API (conectado), MERCADO_LIVRE (desconectado), WIDGET (conectado). **Nenhum canal CLOUD_API** → janela de 24h não se aplica a este workspace.
2. **Nenhum webhook configurado** → sem conflito com outro sistema.
3. Volume: 4 chats e 8 atendimentos, criados entre 2026-12-11 e 2026-12-16; 392 créditos gastos em dezembro. **Contradiz "créditos ilimitados" (R1-Q5) e é pequeno demais para histórico de 90 dias e para ~50 casos rotulados por automação.** Decisões reabertas na rodada 5.

## Rodada 5 — fatos da conta (2026-12-17)

| # | Tema | Decisão |
|---|---|---|
| Q1 | Workspace piloto | Workspace atual (TRIAL) = **sandbox de desenvolvimento**; o usuário fornecerá depois o token do workspace real para piloto e homologação |
| Q2 | Créditos e modelos | Pode gastar créditos (usuário renova). Avaliar modelos de **vários provedores**, não só Anthropic, para escolher o melhor para cada uso |
| Q3 | Canal de alertas | Reaproveitar o canal WhatsApp não oficial `test` como `GPTM \| ALERTAS` (renomeado em 2026-12-17); o usuário conecta o número por QR code |

Fato novo após a rodada: o plano TRIAL limita o workspace a **1 agente** (`AGENTS_LIMIT_REACHED`), já ocupado pelo `Carlito`. A PoC do analista está bloqueada até haver espaço para um agente de teste.

## Rodada 6 — dados de teste e homologação (2026-12-18)

| # | Tema | Decisão |
|---|---|---|
| Q1 | Dados de teste | Desenvolvimento e testes no sandbox com conversas fictícias; homologação com ~50 conversas reais por automação, do workspace real, propostas pelo agente e rotuladas pelo usuário |

Esclarecimentos do usuário na mesma rodada: o agente `Carlito` pode ser modificado como for necessário (virou `GPTM | ANALISTA | POC`, D-029); o canal Z_API "teste" (conectado, trial sem prazo) é o canal de testes (D-034). Depois do benchmark, o widget do site foi desvinculado do agente analista (D-032).

## Rodada 7 — planejamento da Fase 1 (2026-12-18)

| # | Tema | Decisão |
|---|---|---|
| Q1 | Onde roda o analista | Sandbox durante o piloto (usuário recarrega créditos); por cliente-chave, escolha na entrada do cliente (D-039) |
| Q2 | Quando analisar | Cada mensagem agenda; análise após 15 min sem mensagem nova; automação 4 no fim do atendimento (D-040) |

Estado dos canais em 2026-12-18 (após o desvínculo): Z_API "teste" conectado e **sem agente**; MERCADO_LIVRE desconectado, ligado ao agente analista; WIDGET conectado e sem agente; o canal WhatsApp `GPTM | ALERTAS` **não aparece mais** na listagem. As duas primeiras mudanças em relação a 2026-12-17 (Z_API sem agente e canal de alertas ausente) não vieram de chamadas do agente.
