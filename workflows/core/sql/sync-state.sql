-- Estado da sincronização de um cliente. $1 = workspace_id. Datas em epoch ms (formato da API).
SELECT
  (SELECT status = 'active' FROM tenants WHERE workspace_id = $1) AS tenant_active,
  (SELECT (extract(epoch FROM last_seen_at) * 1000)::bigint FROM sync_watermarks
    WHERE workspace_id = $1 AND resource = 'chats') AS chats_watermark_ms,
  (SELECT (extract(epoch FROM last_seen_at) * 1000)::bigint FROM sync_watermarks
    WHERE workspace_id = $1 AND resource = 'interactions') AS interactions_watermark_ms,
  (SELECT (extract(epoch FROM min(start_at)) * 1000)::bigint FROM interactions
    WHERE workspace_id = $1 AND status IN ('RUNNING', 'WAITING')) AS oldest_open_interaction_ms,
  (SELECT config -> 'sync' FROM tenant_configs WHERE workspace_id = $1 AND active) AS sync_config;
