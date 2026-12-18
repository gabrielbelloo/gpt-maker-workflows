-- Libera a trava de sincronização do cliente. $1 workspace_id.
UPDATE sync_locks SET locked_until = now() WHERE workspace_id = $1 AND lock_name = 'sync_api'
RETURNING workspace_id;
