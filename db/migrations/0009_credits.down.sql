-- Reversão de 0009_credits (o consumo pode ser relido da API; os saldos antigos não).
DROP TABLE daily_credit_usages;
DROP TABLE credit_balance_snapshots;
