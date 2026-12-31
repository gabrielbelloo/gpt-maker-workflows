-- Contatos novos por mês de chegada, com origem, comportamento e resultado (automação 8, D-081). Uma linha por cliente ativo com planilha.
-- $1: só este workspace, ou vazio/NULL para todos. Mês de Brasília: o atual e os 3 anteriores. Só leitura; não usa IA.
--
-- Contato = pessoa (identidade única, D-072). Chegada = início da primeira conversa dela. Origem = o que o GPT Maker informou nas
-- primeiras 24 horas dessa conversa: ad (veio de anúncio), referral (outra indicação de origem), none (a primeira mensagem diz que não
-- veio de anúncio) ou unknown. Esses campos só existem no webhook: mensagem lida só pela API não diz de onde veio, e não se supõe.
-- Resultado: ganho e perdido são os que uma pessoa marcou na aba "Oportunidades" (D-073). likely: aberta e na etapa "pronto" (sugestão da IA).
-- Os nomes dos campos de referral não são documentados pelo GPT Maker (hipótese: os do WhatsApp); o que não for reconhecido fica sem detalhe.
WITH t AS MATERIALIZED (
    SELECT t.workspace_id, date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') AS month,
           ARRAY(SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_chat_types', '[]'))) AS excluded_types,
           ARRAY(SELECT jsonb_array_elements_text(COALESCE(c.config->'analysis'->'excluded_context_prefixes', '[]'))) AS excluded_prefixes,
           EXISTS (SELECT 1 FROM opportunities o WHERE o.workspace_id = t.workspace_id) AS has_results -- o radar (automação 1) já analisou alguém
      FROM tenants t
      JOIN tenant_configs c ON c.workspace_id = t.workspace_id AND c.active
     WHERE t.status = 'active' AND (NULLIF($1::text, '') IS NULL OR t.workspace_id = $1::text) AND COALESCE(c.config->'sheets'->>'spreadsheet_id', '') <> ''
), who AS (
    SELECT h.workspace_id, h.chat_id, h.chat_type, h.agent_id, p.person_key, m.sent_at AS first_at, m.from_ad AS first_ad, LEAST(h.created_at, m.sent_at) AS arrived_at
      FROM t
      JOIN chats h ON h.workspace_id = t.workspace_id AND NOT h.is_synthetic AND (h.chat_type IS NULL OR NOT (h.chat_type = ANY (t.excluded_types)))
       AND NOT EXISTS (SELECT 1 FROM unnest(t.excluded_prefixes) AS e(x) WHERE starts_with(h.context_id, e.x))
      JOIN agents a ON a.workspace_id = h.workspace_id AND a.agent_id = h.agent_id AND a.role = 'analyzed'
      JOIN chat_people p ON p.workspace_id = h.workspace_id AND p.chat_id = h.chat_id
     CROSS JOIN LATERAL (SELECT x.sent_at, x.from_ad FROM messages x -- quem nunca escreveu não é contato
                          WHERE x.workspace_id = h.workspace_id AND x.chat_id = h.chat_id AND x.role = 'user' AND x.sent_at IS NOT NULL
                          ORDER BY x.sent_at, x.sequence NULLS LAST LIMIT 1) m
), c AS ( -- todas as conversas de quem chegou no período; first: a que trouxe a pessoa
    SELECT z.*, k.n
      FROM (SELECT w.*, w.chat_id = first_value(w.chat_id) OVER p AS first, first_value(w.arrived_at) OVER p AT TIME ZONE 'America/Sao_Paulo' AS came
              FROM who w WINDOW p AS (PARTITION BY w.workspace_id, w.person_key ORDER BY w.arrived_at, w.chat_id)) z
      JOIN t ON t.workspace_id = z.workspace_id
      JOIN generate_series(0, 3) AS k(n) ON date_trunc('month', z.came) = t.month - k.n * interval '1 month'
), f AS ( -- por pessoa. Resultado: um ganho vale ganho; senão, uma aberta deixa em aberto; senão, perdido
    SELECT c.workspace_id, c.person_key, c.n, min(o.kind) AS kind, min(o.title) AS title, min(o.ref_id) AS ref_id, min(o.url) AS url, min(c.chat_type) FILTER (WHERE c.first) AS chat_type, min(o.agent_id) AS agent_id,
           min(b.first_day) < max(b.last_day) AS returned, bool_or(b.human) AS human, bool_or(s.won IS NOT NULL) AS interested,
           COALESCE(bool_or(s.won), false) AS won, COALESCE(bool_or(s.open), false) AS open, COALESCE(bool_or(s.likely), false) AS likely
      FROM c
      LEFT JOIN LATERAL (
          SELECT CASE WHEN r.ad THEN 'ad' WHEN r.referral IS NOT NULL THEN 'referral' WHEN c.first_ad IS FALSE THEN 'none' ELSE 'unknown' END AS kind,
                 COALESCE(r.referral->>'headline', r.referral->>'title') AS title, COALESCE(r.referral->>'source_id', r.referral->>'sourceId') AS ref_id,
                 split_part(split_part(COALESCE(r.referral->>'source_url', r.referral->>'sourceUrl'), '?', 1), '#', 1) AS url,
                 COALESCE((SELECT i.agent_id FROM interactions i WHERE i.workspace_id = c.workspace_id AND i.chat_id = c.chat_id AND i.agent_id IS NOT NULL
                            ORDER BY i.start_at NULLS LAST, i.interaction_id LIMIT 1), c.agent_id) AS agent_id
            FROM (SELECT bool_or(m.from_ad) AS ad,
                         (array_agg(m.referral ORDER BY m.from_ad IS TRUE DESC, m.sent_at, m.message_id) FILTER (WHERE jsonb_typeof(m.referral) = 'object' AND m.referral <> '{}'))[1] AS referral
                    FROM messages m
                   WHERE m.workspace_id = c.workspace_id AND m.chat_id = c.chat_id AND m.role = 'user' AND m.sent_at BETWEEN c.first_at AND c.first_at + interval '24 hours') r
      ) o ON c.first
     CROSS JOIN LATERAL (
          SELECT (min(m.sent_at) FILTER (WHERE m.role = 'user') AT TIME ZONE 'America/Sao_Paulo')::date AS first_day, (max(m.sent_at) FILTER (WHERE m.role = 'user') AT TIME ZONE 'America/Sao_Paulo')::date AS last_day,
                 COALESCE(bool_or(m.role = 'assistant' AND m.human_user_id IS NOT NULL), false) AS human
            FROM messages m WHERE m.workspace_id = c.workspace_id AND m.chat_id = c.chat_id
      ) b
     CROSS JOIN LATERAL (
          SELECT bool_or(p.status = 'won') AS won, bool_or(p.status = 'open') AS open, bool_or(p.status = 'open' AND p.stage = 'pronto') AS likely
            FROM opportunities p WHERE p.workspace_id = c.workspace_id AND p.chat_id = c.chat_id AND p.hot_at IS NOT NULL
      ) s
     GROUP BY c.workspace_id, c.person_key, c.n
), g AS MATERIALIZED (
    SELECT f.workspace_id, f.n, f.kind, f.title, f.ref_id, f.url, f.chat_type, f.agent_id, count(*) AS people, count(*) FILTER (WHERE f.returned) AS returned, count(*) FILTER (WHERE f.human) AS human,
           count(*) FILTER (WHERE f.interested) AS interested, count(*) FILTER (WHERE f.won) AS won, count(*) FILTER (WHERE f.open AND NOT f.won) AS open, count(*) FILTER (WHERE f.likely AND NOT f.won) AS likely,
           count(*) FILTER (WHERE f.interested AND NOT f.won AND NOT f.open) AS lost
      FROM f
     GROUP BY f.workspace_id, f.n, f.kind, f.title, f.ref_id, f.url, f.chat_type, f.agent_id
)
SELECT t.workspace_id, t.has_results,
       (SELECT jsonb_agg(to_char(t.month - k * interval '1 month', 'YYYY-MM') ORDER BY k) FROM generate_series(0, 3) k) AS months,
       COALESCE((SELECT jsonb_agg(to_jsonb(g) - 'workspace_id' ORDER BY g.n, g.people DESC, g.kind, g.title, g.ref_id, g.url, g.chat_type, g.agent_id) FROM g WHERE g.workspace_id = t.workspace_id), '[]'::jsonb) AS groups,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.agent_id, 'name', a.name) ORDER BY a.agent_id) FROM agents a WHERE a.workspace_id = t.workspace_id), '[]'::jsonb) AS agents
  FROM t
 ORDER BY t.workspace_id;
