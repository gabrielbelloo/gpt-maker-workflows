-- 0004: fila de análises e registro das chamadas ao agente analista (D-037, D-039, D-040, D-054).

-- Workspace que pode hospedar o analista de outros clientes (D-039: no piloto, só o sandbox).
-- Um cliente só manda transcrições para o próprio workspace ou para um com analysis_host.
ALTER TABLE tenants ADD COLUMN analysis_host boolean NOT NULL DEFAULT false;

-- Uma análise a fazer sobre um assunto (chat ou atendimento) por tarefa.
-- Conversa: due_at = última mensagem do cliente + espera de ociosidade, reprogramado a cada mensagem nova.
-- covered_until: última mensagem do cliente que o job cobre (evita reanalisar o que já foi analisado).
CREATE TABLE analysis_jobs (
    id            bigserial   PRIMARY KEY,
    workspace_id  text        NOT NULL REFERENCES tenants (workspace_id),
    job_type      text        NOT NULL,                     -- tarefa (prompt): intent, unresolved...
    subject_type  text        NOT NULL CHECK (subject_type IN ('chat', 'interaction')),
    subject_id    text        NOT NULL,
    covered_until timestamptz,
    due_at        timestamptz NOT NULL,
    status        text        NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending', 'running', 'done', 'failed', 'skipped')),
    attempts      integer     NOT NULL DEFAULT 0,
    locked_until  timestamptz,
    last_error    text,                                     -- mascarado
    result_run_id bigint,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    finished_at   timestamptz
);
-- No máximo um job pendente por tarefa e assunto (o agendamento só reprograma).
CREATE UNIQUE INDEX analysis_jobs_one_pending ON analysis_jobs (workspace_id, job_type, subject_type, subject_id) WHERE status = 'pending';
CREATE INDEX analysis_jobs_subject ON analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until);
CREATE INDEX analysis_jobs_queue ON analysis_jobs (workspace_id, due_at) WHERE status IN ('pending', 'running');

-- Cada chamada ao analista (uma linha por tentativa). context_id é único por chamada.
CREATE TABLE analyst_runs (
    id                    bigserial   PRIMARY KEY,
    workspace_id          text        NOT NULL REFERENCES tenants (workspace_id),
    job_id                bigint      REFERENCES analysis_jobs (id) ON DELETE SET NULL,
    task                  text        NOT NULL,
    prompt_version        text        NOT NULL,
    model                 text,                              -- modelo configurado no agente analista (informativo)
    analysis_workspace_id text        NOT NULL,              -- onde o analista roda (D-039)
    analyst_agent_id      text        NOT NULL,
    context_id            text        NOT NULL,
    attempt               integer     NOT NULL,
    latency_ms            integer,
    success               boolean     NOT NULL,              -- a API respondeu com mensagem
    valid                 boolean     NOT NULL,              -- JSON, schema e evidências conferidos
    output                jsonb,                             -- saída validada (ou nula); trechos de evidência mascarados; retenção 12 meses (2.7)
    dropped_items         integer     NOT NULL DEFAULT 0,    -- itens descartados por evidência inexistente
    error                 text,                              -- mascarado
    created_at            timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, context_id)
);
CREATE INDEX analyst_runs_workspace_created ON analyst_runs (workspace_id, created_at);
CREATE INDEX analyst_runs_workspace_job ON analyst_runs (workspace_id, job_id);
