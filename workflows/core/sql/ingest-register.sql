-- Registra um evento de webhook. Cliente resolvido pelo hash do segredo (nunca pelo payload).
-- $1 segredo, $2 evento, $3 payload (JSON), $4 cabeçalhos (JSON), $5 agente do payload,
-- $6 chave nativa (ou ''), $7 workspaceId do payload (ou ''), $8 erro de contrato (ou '').
-- Nenhuma linha devolvida = cliente não encontrado (segredo inválido ou cliente inativo).
-- Agente fora do cadastro do cliente ou workspace diferente → gravado como 'rejected' (guardado para análise).
WITH t AS (
  SELECT workspace_id FROM tenants
  WHERE webhook_secret_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex') AND status = 'active'
),
v AS (
  SELECT t.workspace_id, $3::jsonb AS payload,
         CASE
           WHEN NULLIF($8, '') IS NOT NULL THEN $8
           WHEN NULLIF($7, '') IS NOT NULL AND $7 <> t.workspace_id THEN 'workspace_mismatch'
           WHEN NOT EXISTS (SELECT 1 FROM agents a WHERE a.workspace_id = t.workspace_id AND a.agent_id = NULLIF($5, ''))
             THEN 'agent_not_registered'
         END AS error
  FROM t
),
k AS (
  SELECT v.*, COALESCE(NULLIF($6, ''), $2 || ':h:' || encode(sha256(convert_to(v.payload::text, 'UTF8')), 'hex')) AS key
  FROM v
)
INSERT INTO inbound_events AS e (workspace_id, event_type, dedupe_key, payload, headers, status, error)
SELECT workspace_id, $2,
       CASE WHEN error IS NULL THEN key ELSE 'rejected:' || key END,
       payload, $4::jsonb,
       CASE WHEN error IS NULL THEN 'pending' ELSE 'rejected' END,
       error
FROM k
ON CONFLICT (workspace_id, dedupe_key) DO UPDATE SET duplicates = e.duplicates + 1
RETURNING e.id, e.workspace_id, e.status, e.error, (xmax <> 0) AS duplicate;
