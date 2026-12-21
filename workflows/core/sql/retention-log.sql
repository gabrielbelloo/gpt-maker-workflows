-- Registra uma execução da retenção em maintenance_runs (auditoria; só contagens) quando houve expurgo ou sobrou
-- trabalho. $1: escopo ('all' ou workspace); $2: meses; $3: contagens (JSON); $4: sobrou trabalho.
INSERT INTO maintenance_runs (task, scope, months, counts, more)
SELECT 'retention', $1, GREATEST($2::int, 12), $3::jsonb, $4::boolean
WHERE $4::boolean OR EXISTS (SELECT 1 FROM jsonb_each_text($3::jsonb) WHERE value::numeric > 0)
RETURNING id;
