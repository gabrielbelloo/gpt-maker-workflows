-- O sandbox hospeda o agente analista durante o piloto (D-039, D-054). Idempotente.
UPDATE tenants SET analysis_host = true
WHERE workspace_id = '3FD62463B3B6203B7502DAA342B74000' AND NOT analysis_host;
