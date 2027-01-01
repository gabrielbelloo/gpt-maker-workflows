-- Prévia do expurgo (não muda nada): quanto passou do prazo em cada tabela. Só roda com dry_run.
-- $1: meses de retenção (12, D-010; nunca menos de 12); $2: só este workspace, ou vazio para todos (testes).
WITH p AS (SELECT now() - make_interval(months => GREATEST($1::int, 12)) AS cutoff, NULLIF($2::text, '') AS ws)
SELECT
  (SELECT count(*) FROM messages m, p WHERE m.purged_at IS NULL AND COALESCE(m.sent_at, m.received_at) < p.cutoff
      AND (p.ws IS NULL OR m.workspace_id = p.ws)) AS messages,
  (SELECT count(*) FROM interactions i, p WHERE i.observation IS NOT NULL AND COALESCE(i.start_at, i.resolved_at, i.transfer_at, i.synced_at) < p.cutoff
      AND (p.ws IS NULL OR i.workspace_id = p.ws)) AS interactions,
  (SELECT count(*) FROM inbound_events e, p WHERE e.purged_at IS NULL AND e.received_at < p.cutoff
      AND e.status IN ('processed', 'failed', 'rejected') AND (p.ws IS NULL OR e.workspace_id = p.ws)) AS inbound_events,
  (SELECT count(*) FROM inbound_events e, p WHERE e.purged_at IS NULL AND e.received_at < p.cutoff
      AND e.status NOT IN ('processed', 'failed', 'rejected') AND (p.ws IS NULL OR e.workspace_id = p.ws)) AS inbound_events_open,
  (SELECT count(*) FROM interaction_events x, p WHERE ((x.details IS NOT NULL AND x.details ?| ARRAY['summary', 'observation']) OR x.context_id IS NOT NULL) AND x.received_at < p.cutoff
      AND (p.ws IS NULL OR x.workspace_id = p.ws)) AS interaction_events,
  (SELECT count(*) FROM analyst_runs r, p WHERE r.purged_at IS NULL AND r.created_at < p.cutoff
      AND (p.ws IS NULL OR r.workspace_id = p.ws)) AS analyst_runs,
  (SELECT count(*) FROM external_actions a, p WHERE a.purged_at IS NULL AND a.created_at < p.cutoff
      AND a.status NOT IN ('pending_approval', 'approved', 'executing', 'sending') AND (p.ws IS NULL OR a.workspace_id = p.ws)) AS external_actions,
  (SELECT count(*) FROM processing_failures f, p WHERE f.created_at < p.cutoff
      AND (p.ws IS NULL OR f.workspace_id = p.ws)) AS processing_failures,
  (SELECT count(*) FROM external_actions o, p WHERE o.purged_at IS NULL AND o.created_at < p.cutoff
      AND o.status IN ('pending_approval', 'approved', 'executing', 'sending') AND (p.ws IS NULL OR o.workspace_id = p.ws)) AS external_actions_open,
  (SELECT count(*) FROM contacts c, p WHERE (c.name IS NOT NULL OR c.phone_e164 IS NOT NULL OR c.email IS NOT NULL)
      AND GREATEST(c.last_seen_at, c.first_seen_at, c.updated_at) < p.cutoff AND (p.ws IS NULL OR c.workspace_id = p.ws)) AS contacts,
  (SELECT count(*) FROM opportunity_signals s, p WHERE s.purged_at IS NULL AND s.created_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS opportunity_signals,
  (SELECT count(*) FROM commercial_fields s, p WHERE s.purged_at IS NULL AND s.updated_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS commercial_fields,
  (SELECT count(*) FROM commercial_field_changes s, p WHERE s.purged_at IS NULL AND s.changed_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS commercial_field_changes,
  (SELECT count(*) FROM commercial_suggestions s, p WHERE s.purged_at IS NULL AND s.created_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS commercial_suggestions,
  (SELECT count(*) FROM recovery_attempts s, p WHERE s.purged_at IS NULL AND s.created_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS recovery_attempts,
  (SELECT count(*) FROM contact_opt_outs s, p WHERE s.purged_at IS NULL AND s.created_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS contact_opt_outs,
  (SELECT count(*) FROM cases s, p WHERE s.purged_at IS NULL AND s.created_at < p.cutoff
      AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS cases,
  (SELECT count(*) FROM attendants s, p WHERE s.last_seen_at < p.cutoff AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS attendants,
  (SELECT count(*) FROM voc_items s, p WHERE s.purged_at IS NULL AND s.said_at < p.cutoff AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS voc_items,
  (SELECT count(*) FROM unanswered_questions s, p WHERE s.purged_at IS NULL AND s.asked_at < p.cutoff AND (p.ws IS NULL OR s.workspace_id = p.ws)) AS unanswered_questions,
  -- Candidatos pela data do chat; o retention-chats.sql ainda poupa quem tem mensagem, atendimento, ação ou análise recente.
  (SELECT count(*) FROM chats h, p WHERE h.anonymized_at IS NULL AND NOT h.is_synthetic
      AND GREATEST(h.last_message_at, h.created_at, h.synced_at) < p.cutoff AND (p.ws IS NULL OR h.workspace_id = p.ws)) AS chats;
