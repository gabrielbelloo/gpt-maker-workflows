-- Registra um evento de webhook. Cliente resolvido pelo hash do segredo (nunca pelo payload).
-- $1 segredo, $2 evento, $3 payload (JSON), $4 cabeçalhos (JSON), $5 agente do payload,
-- $6 chave nativa (ou ''), $7 workspaceId do payload (ou ''), $8 erro de contrato (ou '').
-- Nenhuma linha devolvida = cliente não encontrado (segredo inválido ou cliente inativo).
-- Sem ID nativo (onTransfer, onLackKnowLedge), a chave é o hash do corpo mais uma janela de 10 minutos: o corpo não tem
-- data, então a transferência seguinte do mesmo cliente é idêntica e não pode ser descartada como repetição (D-065).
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
s AS (
  SELECT v.*, CASE WHEN v.error IS NULL THEN '' ELSE 'rejected:' END
              || COALESCE(NULLIF($6, ''), $2 || ':h:' || encode(sha256(convert_to(v.payload::text, 'UTF8')), 'hex')) AS stem,
         floor(extract(epoch FROM now()) / 600)::bigint AS slot
  FROM v
),
k AS (
  SELECT s.*, CASE WHEN NULLIF($6, '') IS NOT NULL THEN s.stem
                   -- Repetição que cai na janela seguinte ainda conta para a primeira, se chegou há menos de 10 minutos.
                   ELSE COALESCE((SELECT p.dedupe_key FROM inbound_events p
                                   WHERE p.workspace_id = s.workspace_id AND p.dedupe_key = s.stem || ':' || (s.slot - 1)
                                     AND p.received_at > now() - interval '10 minutes'), s.stem || ':' || s.slot) END AS key
  FROM s
)
INSERT INTO inbound_events AS e (workspace_id, event_type, dedupe_key, payload, headers, status, error)
SELECT workspace_id, $2,
       key,
       payload, $4::jsonb,
       CASE WHEN error IS NULL THEN 'pending' ELSE 'rejected' END,
       error
FROM k
ON CONFLICT (workspace_id, dedupe_key) DO UPDATE SET duplicates = e.duplicates + 1
RETURNING e.id, e.workspace_id, e.status, e.error, (xmax <> 0) AS duplicate;
