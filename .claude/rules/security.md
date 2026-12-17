# Regra: segurança e proteção do ambiente

Vale para todo o repositório.

## Segredos
- Segredos só em `.env` (ignorado pelo git) ou nas credenciais do n8n. `.env.example` lista as variáveis sem valores.
- Nunca imprimir, logar, commitar ou citar no chat valores de token/senha/chave. Em scripts, ler o token do arquivo e mascarar saídas (`sed 's/=.*/=<definido>/'`).
- Exportações de workflow n8n não podem conter credenciais em texto; conferir antes de versionar (`grep -iE "token|password|secret|apikey|bearer"`).
- Antes de cada commit: `git diff --cached` sem segredos.

## Ações com efeito externo
Exigem autorização expressa do usuário **a cada ação**, citando alvo e efeito:
- `POST`/`PUT`/`DELETE` na API do GPT Maker (agentes, treinamentos, intenções, configurações, webhooks, canais, envio de mensagens, criação de agentes).
- Ativar ou publicar workflows n8n que recebam eventos reais ou produzam efeitos externos.
- Envio de mensagens (GPT Maker, WAHA, e-mail).
- Gravação em CRM de produção; exclusões; alterações em banco de produção.

Permitido sem pedir: leituras `GET` na API do GPT Maker com o token do projeto; operações no banco local de desenvolvimento; escrita em arquivos do repositório; testes com mocks/fixtures.

## Webhooks recebidos
- URL com segredo longo e aleatório; rejeitar chamadas sem ele.
- Validar o payload contra o contrato em `docs/project/WEBHOOK_CATALOG.md`.
- Conferir dados críticos na API antes de qualquer efeito externo.
- Validar `workspace_id`/`agentId` contra o cadastro de clientes; nunca confiar só no payload.

## Dados pessoais (LGPD)
- Coletar só o necessário às 13 automações.
- Mascarar telefone/e-mail em logs e em evidências de teste versionadas.
- Fixtures versionadas usam dados fictícios ou anonimizados.
- Retenção: mensagens brutas 12 meses; agregados sem dados pessoais sem prazo.
- Gemini gratuito (e qualquer serviço que treine com os dados) é proibido para dados reais.
