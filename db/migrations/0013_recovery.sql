-- 0013: recuperador de oportunidades (automação 2, D-075). Reversão: 0013_recovery.down.sql

-- Mensagem que perde o sentido se o cliente escrever depois deste momento: o executor confere no banco e na API antes de enviar.
ALTER TABLE external_actions ADD COLUMN cancel_if_customer_after timestamptz
    CHECK (cancel_if_customer_after IS NULL OR action_type = 'send_message');
ALTER TABLE external_actions DROP CONSTRAINT external_actions_status_check;
ALTER TABLE external_actions ADD CONSTRAINT external_actions_status_check
    CHECK (status IN ('pending_approval', 'approved', 'executing', 'sending', 'executed', 'failed', 'rejected', 'expired', 'uncertain', 'suppressed', 'cancelled'));

-- Uma linha por retomada: do pedido de rascunho até a proposta. O envio e a decisão ficam em external_actions.
CREATE TABLE recovery_attempts (
    id             bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id   text        NOT NULL,
    opportunity_id bigint      NOT NULL,
    job_id         bigint      NOT NULL,                   -- análise que escreve o rascunho
    -- drafting: a IA ainda não respondeu; proposed: na fila de aprovação; manual: canal sem envio automático;
    -- shadow: modo sombra, nada vai para a fila; waiting: há algo combinado para depois; stopped: não contatar;
    -- failed: sem rascunho aproveitável; cancelled: o cliente escreveu ou a oportunidade fechou antes da proposta.
    status         text        NOT NULL DEFAULT 'drafting'
                               CHECK (status IN ('drafting', 'proposed', 'manual', 'shadow', 'waiting', 'stopped', 'failed', 'cancelled')),
    reason         text,                                   -- por que propor, esperar ou parar (mascarado)
    message        text,                                   -- rascunho
    action_id      bigint      REFERENCES external_actions (id),
    baseline_at    timestamptz NOT NULL,                   -- última mensagem do cliente quando a retomada foi decidida
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    purged_at      timestamptz,
    PRIMARY KEY (workspace_id, id),
    CHECK ((status = 'proposed') = (action_id IS NOT NULL)),
    CHECK (purged_at IS NOT NULL OR status NOT IN ('proposed', 'manual', 'shadow') OR message IS NOT NULL),
    FOREIGN KEY (workspace_id, opportunity_id) REFERENCES opportunities (workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX recovery_attempts_one_draft ON recovery_attempts (workspace_id, opportunity_id) WHERE status = 'drafting';
CREATE INDEX recovery_attempts_opportunity ON recovery_attempts (workspace_id, opportunity_id, id);
CREATE INDEX recovery_attempts_created ON recovery_attempts (workspace_id, created_at);
CREATE INDEX recovery_attempts_action ON recovery_attempts (workspace_id, action_id) WHERE action_id IS NOT NULL;
CREATE INDEX recovery_attempts_retention ON recovery_attempts (created_at) WHERE purged_at IS NULL;

-- Quem pediu para não ser contatado. Vale para todas as conversas da mesma pessoa; só uma pessoa desfaz.
CREATE TABLE contact_opt_outs (
    id                  bigint      GENERATED ALWAYS AS IDENTITY,
    workspace_id        text        NOT NULL,
    chat_id             text        NOT NULL,
    source              text        NOT NULL CHECK (source IN ('customer', 'human')), -- o cliente pediu na conversa ou alguém marcou na planilha
    evidence_message_id text,
    evidence_quote      text,                              -- mascarado
    created_by          text        NOT NULL,              -- 'ai', 'rule' ou o responsável informado na planilha
    created_at          timestamptz NOT NULL DEFAULT now(),
    revoked_by          text,
    revoked_at          timestamptz,
    purged_at           timestamptz,
    PRIMARY KEY (workspace_id, id),
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
    CHECK (source = 'human' OR evidence_message_id IS NOT NULL),
    FOREIGN KEY (workspace_id, chat_id) REFERENCES chats (workspace_id, chat_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX contact_opt_outs_active ON contact_opt_outs (workspace_id, chat_id) WHERE revoked_at IS NULL;
CREATE INDEX contact_opt_outs_retention ON contact_opt_outs (created_at) WHERE purged_at IS NULL;

-- A pessoa de cada conversa, pelo vínculo de identidade do momento (D-072); sem vínculo, o contato; sem contato, a conversa.
CREATE VIEW chat_people AS
SELECT h.workspace_id, h.chat_id, COALESCE('person:' || l.person_id, 'contact:' || h.contact_id, 'chat:' || h.chat_id) AS person_key
  FROM chats h
  LEFT JOIN identity_links l ON l.workspace_id = h.workspace_id AND l.contact_id = h.contact_id;
