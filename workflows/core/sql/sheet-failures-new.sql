-- Falhas de planilha ainda não registradas. $1: JSON dos eventos de sheetFailure (src/sheets.js). O id do evento leva
-- a hora: a mesma falha, repetida a cada 5 minutos, entra em processing_failures no máximo uma vez por hora.
SELECT e.v AS event
  FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS e(v, ord)
 WHERE NOT EXISTS (SELECT 1 FROM processing_failures f
                    WHERE f.input_ref = 'execution:' || (e.v->'execution'->>'id') AND f.created_at > now() - interval '2 hours')
 ORDER BY e.ord;
