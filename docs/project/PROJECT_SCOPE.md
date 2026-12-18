# Escopo do projeto — GPT Maker Intelligence

Status: **aprovado** (prompt mestre + Grill Me confirmado pelo usuário em 2026-12-16).
A lista abaixo é uma whitelist: nada fora dela é desenvolvido. Os números são os identificadores originais.

## Contexto de negócio

- O usuário trabalha no próprio GPT Maker. O piloto roda no workspace dele.
- Os agentes analisados podem ser do GPT Maker ou de outras empresas (clientes-chave), portanto **regras de negócio são configuráveis por cliente** (cliente = workspace GPT Maker).
- Não há CRM em uso. Há um Stripe, sem acesso para o projeto.

## Módulo VENDEDOR — inteligência comercial

Responsabilidade: identificar, qualificar, acompanhar e recuperar oportunidades comerciais a partir das interações.

### 1 — Radar de intenção de compra
Identificar sinais de intenção comercial nas conversas: interesse em produtos/serviços, urgência, orçamento, objeções, prazo de contratação, proximidade de compra.
**Regras confirmadas (padrão do piloto, configuráveis por cliente):**
- Por evento (nova mensagem do cliente; a análise roda após 15 min sem mensagem nova — D-040): nota 0–100, etapa (curioso / avaliando / negociando / pronto para comprar) e sinais com trecho de evidência.
- Sem evidência → sinal vazio.
- Nota ≥ 70 = oportunidade "quente": linha na planilha + alerta WhatsApp.
- Lista de produtos e nota de corte na configuração do cliente.

### 2 — Recuperador inteligente de oportunidades
Identificar negociações paradas, propostas sem evolução e contatos interessados que não avançaram; propor recuperação conforme contexto e regras do usuário.
**Regras confirmadas:**
- "Parada" = nota ≥ 50 e 3 dias sem mensagem do cliente (lote diário).
- IA escreve a retomada → usuário aprova na planilha → envio pelo chat do GPT Maker (`send-message`).
- Máximo 2 tentativas, 7 dias de intervalo; para se o cliente responder ou pedir para não ser contatado.
- Falha por janela de 24h (WhatsApp oficial) → caso vira "abordagem manual".

### 15 — Identidade única do cliente
Consolidar o mesmo cliente entre canais, evitando duplicidades e sem mesclar pessoas diferentes.
**Regras confirmadas:**
- Telefone E.164 idêntico ou e-mail idêntico → vínculo automático.
- Qualquer outra coincidência (nome parecido, parcial) → fila de revisão; nunca vínculo automático.
- Vínculo em tabela de ligação reversível; sem fusão física.

### 16 — CRM que se atualiza sozinho
Extrair informações relevantes das conversas e atualizar o registro comercial, validando antes de alterar.
**Regras confirmadas:**
- Campos: produto de interesse, necessidade, orçamento, prazo, objeções, compromissos.
- Nunca sobrescrever campo editado por humano.
- Substituir valor só com confiança ≥ 0,8; abaixo disso, sugestão na planilha.
- Registro de toda alteração (antes, depois, origem, mensagem).
- Destino: registro comercial canônico no Postgres + adaptadores de CRM. HubSpot gratuito apenas para homologação (gravação automática lá). CRM real de produção: gravação com aprovação.

## Módulo ATENDENTE — atendimento que evolui

Responsabilidade: **exclusivamente** a automação 4.

### 4 — Detector de problemas não resolvidos
Analisar atendimentos finalizados e identificar os encerrados sem solução.
**Regras confirmadas:**
- Gatilho: fim de atendimento (`onFinishInteraction`).
- Sinais: (a) última mensagem do cliente sem resposta; (b) insatisfação explícita; (c) encerramento por inatividade logo após pendência; (d) transferência sem resposta humana; (e) mesmo cliente volta em até 7 dias com o mesmo assunto.
- Saída: severidade + justificativa com mensagens citadas.
- Graves → alerta WhatsApp imediato; todos → planilha com status (aberto / em tratamento / resolvido / falso positivo); resumo semanal.

## Módulo ESTRATÉGICO — inteligência de negócio

Responsabilidade: transformar dados de atendimento e operação em inteligência de decisão.

### 7 — Voice of Customer
Reclamações, elogios, necessidades, dificuldades, tendências, padrões, problemas recorrentes.
**Regras confirmadas:** lista inicial de categorias (proposta após amostra) + categorias emergentes sugeridas pela IA e aprovadas pelo usuário; cada item rastreável até chat e mensagem; relatório semanal no Sheets.

### 8 — Inteligência de origem e conversão
Relacionar origem dos contatos a comportamento e resultado comercial, sem inventar origem.
**Regras confirmadas:** origem apenas por `fromAd`, `referral`, canal e agente; sem dado → "desconhecida". Ganho/perdido marcado por humano na planilha; IA só sugere "provável ganho". Integração com plataformas de anúncio: pendente (plataformas não informadas) e só com autorização futura.

### 14 — Controle inteligente de consumo de créditos
Consumo por workspace e agente, padrões, anomalias, evolução, riscos e projeções com dados reais da API.
**Regras confirmadas:** créditos ilimitados no piloto → foco em consumo por agente/modelo/dia; anomalia = consumo diário > 2× mediana de 14 dias; relatório semanal; projeção de esgotamento só se a API retornar saldo finito. Antecipada para logo após a infraestrutura.

### 18 — Detector de gargalos operacionais
Atrasos, tempo entre etapas, transferências, demora humana, produtividade, etapas críticas.
**Regras confirmadas:** indicadores — tempo até início, tempo transferência→humano, duração, nº de transferências, fila por horário/agente/atendente; alerta acima do percentil 90 das últimas 4 semanas.

### 21 — Alerta antecipado de churn
Sinais de insatisfação e risco de cancelamento, com classificação fundamentada e encaminhamento para retenção.
**Regras confirmadas:** sinais — menção a cancelar/trocar/concorrente, reclamações repetidas, casos da automação 4, piora de sentimento, problemas de cobrança, queda brusca de contato; classificação baixo/médio/alto com justificativa; alto → alerta + fila de retenção; retenção é ação humana, sem mensagem automática. Sem Stripe: só dados de conversa.

## Módulo TREINADOR — evolução contínua dos agentes

Responsabilidade: qualidade dos agentes, lacunas de conhecimento, evolução de treinamentos.

### 9 — Fábrica automática de conhecimento
Registrar e agrupar perguntas sem resposta, investigar causa, consultar materiais, sugerir treinamentos fundamentados, submeter à aprovação.
**Regras confirmadas:** fontes — treinamentos atuais, gptmaker.ai, developer.gptmaker.ai e central de ajuda (se houver); investigar causa (falta de treinamento, treinamento confuso, comportamento); rascunho com fontes → aprovação na planilha → criação de treinamento de texto via API.

### 10 — Laboratório de testes e qualidade
Perguntas de referência, testes controlados, comparação com critérios, inconsistências, regressões, impacto de alterações — reproduzível entre versões.
**Regras confirmadas:** perguntas de referência das dúvidas reais mais frequentes com resposta esperada aprovada; execução nos agentes reais via conversa com `contextId` `gptm-lab-*` excluído das análises; avaliação determinística + nota do analista; semanal e após cada mudança de treinamento.

### 24 — Auditor e consultor automático de agentes
Contradições, lacunas, problemas de configuração, conflitos, repetições, oportunidades de melhoria — recomendações sem executar mudanças.
**Regras confirmadas:** semanal, todos os agentes do workspace (configurações, comportamento, intenções, treinamentos); recomendações priorizadas e justificadas na planilha; nunca aplica mudanças.

## Fora do escopo (exemplos explícitos)
- Qualquer automação não numerada acima.
- CRM próprio além do registro comercial canônico necessário às automações 1, 2, 15 e 16.
- Envio automático de mensagens a clientes sem aprovação.
- Integração com Stripe ou plataformas de anúncio (registradas como dependências futuras, não construídas).
