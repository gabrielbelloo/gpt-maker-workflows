-- Tenta pegar a trava de sincronização do cliente por 55 minutos. $1 workspace_id.
-- Devolve uma linha (acquired = true) se conseguiu; nenhuma linha se outra execução está com ela.
INSERT INTO sync_locks AS t (workspace_id, lock_name, locked_until)
SELECT $1, 'sync_api', now() + interval '55 minutes'
WHERE EXISTS (SELECT 1 FROM tenants WHERE workspace_id = $1)
ON CONFLICT (workspace_id, lock_name) DO UPDATE
  SET locked_until = EXCLUDED.locked_until
  WHERE t.locked_until < now()
RETURNING true AS acquired;
