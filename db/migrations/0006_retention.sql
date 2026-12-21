-- 0006: retenção de dados pessoais (D-010: mensagens brutas 12 meses; agregados sem dados pessoais sem prazo; D-059).
-- O expurgo apaga o conteúdo e mantém a linha (datas, papéis, contagens seguem valendo para indicadores).
ALTER TABLE messages         ADD COLUMN purged_at timestamptz;
ALTER TABLE inbound_events   ADD COLUMN purged_at timestamptz;
ALTER TABLE analyst_runs     ADD COLUMN purged_at timestamptz;
ALTER TABLE external_actions ADD COLUMN purged_at timestamptz;

-- Índices de varredura da retenção: parciais (só o que ainda tem conteúdo) e pela data, sem workspace_id na frente,
-- porque a varredura agendada é global (exceção registrada em D-059). As expressões são as mesmas do retention-purge.sql.
CREATE INDEX messages_retention ON messages ((COALESCE(sent_at, received_at))) WHERE purged_at IS NULL;
CREATE INDEX interactions_retention ON interactions ((COALESCE(start_at, resolved_at, transfer_at, synced_at))) WHERE observation IS NOT NULL;
CREATE INDEX inbound_events_retention ON inbound_events (received_at) WHERE purged_at IS NULL;
CREATE INDEX interaction_events_retention ON interaction_events (received_at) WHERE details IS NOT NULL;
CREATE INDEX analyst_runs_retention ON analyst_runs (created_at) WHERE purged_at IS NULL;
CREATE INDEX external_actions_retention ON external_actions (created_at) WHERE purged_at IS NULL;
CREATE INDEX processing_failures_retention ON processing_failures (created_at);

-- Conteúdo expurgado nunca volta: uma releitura da API ou um webhook atrasado não regrava texto, mídia ou origem.
CREATE FUNCTION messages_keep_purged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.purged_at IS NOT NULL THEN
        NEW.text := NULL;
        NEW.media := NULL;
        NEW.referral := NULL;
        NEW.purged_at := OLD.purged_at;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER messages_keep_purged BEFORE UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION messages_keep_purged();

-- Registro operacional das manutenções (auditoria LGPD: quanto foi expurgado e quando). Sem dados pessoais:
-- só contagens por tabela. Tabela técnica global (como schema_migrations), sem workspace_id.
CREATE TABLE maintenance_runs (
    id         bigserial   PRIMARY KEY,
    task       text        NOT NULL CHECK (task IN ('retention')),
    scope      text        NOT NULL,                     -- 'all' ou o workspace (testes)
    months     integer     NOT NULL,
    counts     jsonb       NOT NULL,
    more       boolean     NOT NULL,                     -- sobrou trabalho para a próxima execução
    ran_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_runs_task ON maintenance_runs (task, ran_at);
