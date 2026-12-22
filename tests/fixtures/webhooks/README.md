# Fixtures de webhook do GPT Maker

**Fictícias**, montadas a partir dos campos de referência do prompt mestre (`docs/project/WEBHOOK_CATALOG.md`).
Não são amostras reais: tipos e formatos (datas em epoch ms ou ISO, `fromAd` booleano, mídias em lista) são hipótese.
Amostras reais anonimizadas ficam em `real/<evento>/NNN.json` (geradas por `tests/tools/webhook_samples.py --write`; corpo em `payload`).

Agente fictício `AGWEBHOOKTESTE00000000000000000A`, workspace fictício `WSWEBHOOKTESTE` (criados e apagados pelo teste de integração).
