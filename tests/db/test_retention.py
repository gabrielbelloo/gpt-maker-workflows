"""Testes da migração 0006_retention e das consultas de retenção (D-010, D-059).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_retention.
As consultas são as mesmas embutidas no GPTM | CORE | MANUTENCAO | RETENCAO, executadas com PREPARE/EXECUTE.
Dados fictícios. Uso: python -I tests/db/test_retention.py
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import psql  # noqa: E402

TEST_DB = "gptm_intel_test_retention"
WS, OTHER_WS = "WSRETENCAOTESTE", "WSRETENCAOOUTRO"
SQL_DIR = REPO / "workflows" / "core" / "sql"
OLD, NEW = "now() - interval '13 months'", "now() - interval '11 months'"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", *args, "--db", TEST_DB], cwd=REPO,
                          capture_output=True, text=True, encoding="utf-8")


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(value) -> str:
    if value is None:
        return "NULL"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    assert "$q$" not in text
    return f"$q${text}$q$"


def call(name: str, *params) -> list[list[str]]:
    query = (SQL_DIR / name).read_text(encoding="utf-8").strip().rstrip(";")
    out = sql(f"PREPARE s AS {query};\nEXECUTE s({', '.join(lit(p) for p in params)});\nDEALLOCATE s;")
    return [line.split("|") for line in out.splitlines() if line]


COLS = ["messages", "interactions", "inbound_events", "interaction_events", "analyst_runs", "external_actions", "processing_failures"]


def counts(row: list[str]) -> dict[str, int]:
    return {k: int(v) for k, v in zip(COLS, row)}


class RetentionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        result = run("db/migrate.py", "up")
        assert result.returncode == 0, result.stderr

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE contacts, maintenance_runs, processing_failures, external_actions, analyst_runs, interaction_events, inbound_events, messages, "
            "interactions, chats, tenant_configs, tenants CASCADE;")
        sql(f"INSERT INTO tenants (workspace_id, name) VALUES ('{WS}', 'Cliente ficticio'), ('{OTHER_WS}', 'Outro');")
        for ws in (WS, OTHER_WS):
            self.seed(ws)

    def seed(self, ws: str):
        pay = json.dumps({"method": "POST", "path": "/v2/chat/C1/send-message", "body": {"message": "Oi Fulano, 5511900000001"}})
        sql(f"""
INSERT INTO chats (workspace_id, chat_id, chat_type) VALUES ('{ws}', 'C1', 'Z_API');
INSERT INTO chats (workspace_id, chat_id, context_id, chat_type, is_synthetic, created_at, last_message_at, synced_at) VALUES
  ('{ws}', 'C-OLD', '5511900000001', 'Z_API', false, {OLD}, {OLD}, {OLD}),
  ('{ws}', 'C-SYNTH', 'gptm-analyst-0000', 'API', true, {OLD}, {OLD}, {OLD}),
  ('{ws}', 'C-RECENT', '5511900000002', 'Z_API', false, {OLD}, {NEW}, {OLD}),
  ('{ws}', 'C-RESYNCED', '5511900000003', 'Z_API', false, {OLD}, {OLD}, now());
INSERT INTO contacts (workspace_id, contact_id, name, phone_e164, email, first_seen_at, last_seen_at, updated_at) VALUES
  ('{ws}', 'CT-OLD', 'Fulano Ficticio', '+5511900000001', 'fulano@exemplo.test', {OLD}, {OLD}, {OLD}),
  ('{ws}', 'CT-NEW', 'Ciclano Ficticio', '+5511900000002', NULL, {OLD}, {NEW}, {OLD}),
  ('{ws}', 'CT-NODATE', NULL, '+5511900000004', NULL, NULL, NULL, {OLD}),
  ('{ws}', 'CT-TOUCHED', 'Beltrano', NULL, NULL, {OLD}, {OLD}, now());
INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, media, referral, sent_at, source) VALUES
  ('{ws}', 'M-OLD', 'C1', 'user', 'TEXT', 'Meu telefone e 5511900000001', '{{"url":"x"}}', '{{"ad":"y"}}', {OLD}, 'api'),
  ('{ws}', 'M-NEW', 'C1', 'user', 'TEXT', 'Mensagem recente', NULL, NULL, {NEW}, 'api'),
  ('{ws}', 'M-NULLDATE', 'C1', 'user', 'TEXT', 'Sem data', NULL, NULL, NULL, 'webhook');
UPDATE messages SET received_at = {OLD} WHERE workspace_id = '{ws}' AND message_id = 'M-NULLDATE';
INSERT INTO interactions (workspace_id, interaction_id, chat_id, status, start_at, observation) VALUES
  ('{ws}', 'I-OLD', 'C1', 'RESOLVED', {OLD}, 'Cliente Fulano reclamou'), ('{ws}', 'I-NEW', 'C1', 'RESOLVED', {NEW}, 'Recente'),
  ('{ws}', 'I-NOSTART', 'C1', 'RESOLVED', NULL, 'Sem inicio');
UPDATE interactions SET resolved_at = {OLD} WHERE workspace_id = '{ws}' AND interaction_id = 'I-NOSTART';
INSERT INTO inbound_events (workspace_id, event_type, dedupe_key, payload, headers, received_at, status) VALUES
  ('{ws}', 'onNewMessage', 'k-old', '{{"message":"oi 5511900000001"}}', '{{"x":"y"}}', {OLD}, 'processed'),
  ('{ws}', 'onNewMessage', 'k-open', '{{"message":"fila"}}', NULL, {OLD}, 'retry'),
  ('{ws}', 'onNewMessage', 'k-new', '{{"message":"novo"}}', NULL, {NEW}, 'processed');
INSERT INTO interaction_events (workspace_id, dedupe_key, event_type, received_at, details) VALUES
  ('{ws}', 'x-old', 'onFinishInteraction', {OLD}, '{{"summary":"Fulano","protocol":"P1"}}'),
  ('{ws}', 'x-old2', 'onFinishInteraction', {OLD}, '{{"observation":"so isso"}}'),
  ('{ws}', 'x-ctx', 'onTransfer', {OLD}, NULL),
  ('{ws}', 'x-new', 'onFinishInteraction', {NEW}, '{{"summary":"Recente"}}');
UPDATE interaction_events SET context_id = '5511900000001' WHERE workspace_id = '{ws}' AND dedupe_key IN ('x-ctx', 'x-old', 'x-new');
INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output, created_at) VALUES
  ('{ws}', 't', 'v1', '{ws}', 'A', 'gptm-analyst-old', 1, true, true, '{{"q":"Fulano"}}', {OLD}),
  ('{ws}', 't', 'v1', '{ws}', 'A', 'gptm-analyst-new', 1, true, true, '{{"q":"x"}}', {NEW});
INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, summary, requires_approval,
                              status, approved_by, approved_at, expires_at, created_at, decision_note, result) VALUES
  ('{ws}', 'send_message', 'a2:t', 'msg:old', '{pay}', repeat('a', 64), 'Oi Fulano', true, 'executed', 'G', now(), now(), {OLD}, 'ok Fulano', '{{"status":200}}'),
  ('{ws}', 'send_message', 'a2:t', 'msg:old-pending', '{pay}', repeat('a', 64), 'Oi', true, 'pending_approval', NULL, NULL, now(), {OLD}, NULL, NULL),
  ('{ws}', 'send_message', 'a2:t', 'msg:new', '{pay}', repeat('a', 64), 'Oi', true, 'executed', 'G', now(), now(), {NEW}, NULL, NULL);
INSERT INTO processing_failures (workspace_id, workflow, error_class, error_message, created_at) VALUES
  ('{ws}', 'W', 'permanent', 'velha', {OLD}), ('{ws}', 'W', 'permanent', 'nova', {NEW});""")

    def test_01_migration_down_and_up(self):
        ups = [p.name for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql")]
        later = len([n for n in ups if n >= "0006"])
        self.assertEqual(run("db/migrate.py", "down", "--steps", str(later)).returncode, 0)
        self.assertEqual(sql("SELECT count(*) FROM information_schema.columns WHERE column_name = 'purged_at'"), "0")
        self.assertEqual(run("db/migrate.py", "up").returncode, 0)
        self.assertEqual(sql("SELECT count(*) FROM schema_migrations"), str(len(ups)))
        self.assertEqual(sql("SELECT count(*) FROM information_schema.columns WHERE column_name = 'purged_at'"), "4")
        self.assertEqual(sql("SELECT count(*) FROM pg_indexes WHERE indexname LIKE '%_retention'"), "8")
        self.assertEqual(sql("SELECT to_regclass('maintenance_runs') IS NOT NULL"), "t")

    def test_02_preview_counts_only_what_passed_the_deadline(self):
        prev = call("retention-preview.sql", "12", WS)[0]
        self.assertEqual(counts(prev[:3] + prev[4:8]), {"messages": 2, "interactions": 2, "inbound_events": 1, "interaction_events": 3,
                                                       "analyst_runs": 1, "external_actions": 1, "processing_failures": 1})
        self.assertEqual(prev[3], "1", "evento antigo ainda na fila é contado à parte (não é expurgado)")
        self.assertEqual(prev[8], "1", "ação antiga ainda pendente também")
        self.assertEqual(prev[9:], ["2"], "contatos sem atividade (sem data usa updated_at)")
        self.assertEqual(call("retention-preview.sql", "12", "")[0][0], "4", "todos os clientes")
        self.assertEqual(sql("SELECT count(*) FROM messages WHERE text IS NULL"), "0", "prévia não muda nada")

    def test_03_purge_removes_content_keeps_rows_and_isolates_clients(self):
        row = call("retention-purge.sql", "12", WS, "1000")[0]
        q = lambda s: sql(s.replace("WS", f"'{WS}'"))
        self.assertEqual(counts(row[:7]), {"messages": 2, "interactions": 2, "inbound_events": 1, "interaction_events": 3,
                                           "analyst_runs": 1, "external_actions": 1, "processing_failures": 1})
        self.assertEqual(row[7:], ["f", "1", "1", "2"], "sem mais trabalho; abertos contados; contatos anonimizados")
        self.assertEqual(q("SELECT contact_id, coalesce(name, '-'), coalesce(phone_e164, '-'), coalesce(email, '-'), last_seen_at IS NOT NULL "
                           "FROM contacts WHERE workspace_id = WS ORDER BY 1").splitlines(),
                         ["CT-NEW|Ciclano Ficticio|+5511900000002|-|t", "CT-NODATE|-|-|-|f", "CT-OLD|-|-|-|t", "CT-TOUCHED|Beltrano|-|-|t"],
                         "anonimiza só sem atividade; linha e datas ficam")
        self.assertEqual(q("SELECT chat_id, coalesce(context_id, '-') FROM chats WHERE workspace_id = WS ORDER BY 1").splitlines(),
                         ["C1|-", "C-OLD|5511900000001", "C-RECENT|5511900000002", "C-RESYNCED|5511900000003", "C-SYNTH|gptm-analyst-0000"],
                         "chats.context_id não é anonimizado (faz parte do chat_id em chats de API; D-061)")
        self.assertEqual(q("SELECT message_id, text IS NULL, media IS NULL, referral IS NULL, purged_at IS NOT NULL, role, sent_at IS NOT NULL "
                           "FROM messages WHERE workspace_id = WS ORDER BY message_id").splitlines(),
                         ["M-NEW|f|t|t|f|user|t", "M-NULLDATE|t|t|t|t|user|f", "M-OLD|t|t|t|t|user|t"])
        self.assertEqual(q("SELECT interaction_id, observation FROM interactions WHERE workspace_id = WS ORDER BY 1").splitlines(),
                         ["I-NEW|Recente", "I-NOSTART|", "I-OLD|"], "sem data de início usa a de fim")
        self.assertEqual(q("SELECT dedupe_key, payload::text, headers IS NULL, purged_at IS NOT NULL FROM inbound_events "
                           "WHERE workspace_id = WS ORDER BY 1").splitlines(),
                         ['k-new|{"message": "novo"}|t|f', 'k-old|{}|t|t', 'k-open|{"message": "fila"}|t|f'])
        self.assertEqual(q("SELECT dedupe_key, coalesce(details::text, '') FROM interaction_events WHERE workspace_id = WS ORDER BY 1").splitlines(),
                         ['x-ctx|', 'x-new|{"summary": "Recente"}', 'x-old|{"protocol": "P1"}', 'x-old2|'])
        self.assertEqual(q("SELECT count(*) FROM interaction_events WHERE workspace_id = WS AND context_id IS NOT NULL AND received_at < now() - interval '12 months'"), "0")
        self.assertEqual(q("SELECT context_id, output IS NULL FROM analyst_runs WHERE workspace_id = WS ORDER BY 1").splitlines(),
                         ["gptm-analyst-new|f", "gptm-analyst-old|t"])
        self.assertEqual(q("SELECT idempotency_key, payload::text, summary IS NULL, status FROM external_actions WHERE workspace_id = WS ORDER BY 1").splitlines()[0:2],
                         ['msg:new|{"body": {"message": "Oi Fulano, 5511900000001"}, "path": "/v2/chat/C1/send-message", "method": "POST"}|f|executed',
                          'msg:old|{"body": {}, "path": "/v2/chat/C1/send-message", "method": "POST"}|t|executed'])
        self.assertEqual(q("SELECT decision_note IS NULL, result IS NULL, approved_by, status FROM external_actions WHERE workspace_id = WS "
                           "AND idempotency_key = 'msg:old'"), "t|t|G|executed", "observação e resposta apagadas; quem aprovou e o desfecho ficam")
        self.assertEqual(q("SELECT purged_at IS NULL FROM external_actions WHERE workspace_id = WS AND idempotency_key = 'msg:old-pending'"), "t",
                         "ação ainda pendente não é tocada")
        self.assertEqual(q("SELECT string_agg(error_message, ',') FROM processing_failures WHERE workspace_id = WS"), "nova")
        # Outro cliente intacto; nova rodada não faz nada.
        self.assertEqual(sql(f"SELECT count(*) FROM messages WHERE workspace_id = '{OTHER_WS}' AND text IS NULL"), "0")
        self.assertEqual(sql(f"SELECT count(*) FROM processing_failures WHERE workspace_id = '{OTHER_WS}'"), "2")
        self.assertEqual(counts(call("retention-purge.sql", "12", WS, "1000")[0][:7]), dict.fromkeys(COLS, 0))

    def test_04_batches_and_never_less_than_12_months(self):
        rounds = 0
        while True:
            rounds += 1
            row = call("retention-purge.sql", "12", "", "1")
            if row[0][7] == "f":
                break
            self.assertLess(rounds, 20)
        self.assertGreater(rounds, 2, "lote de 1: várias rodadas")
        self.assertEqual(sql("SELECT count(*) FROM messages WHERE purged_at IS NOT NULL"), "4")
        self.assertEqual(sql("SELECT count(*) FROM messages WHERE text IS NOT NULL"), "2", "as recentes dos dois clientes ficam")
        # Pedir 1 mês não expurga o que tem 11 meses: mínimo de 12.
        self.assertEqual(counts(call("retention-purge.sql", "1", "", "1000")[0][:7]), dict.fromkeys(COLS, 0))
        self.assertEqual(call("retention-preview.sql", "0", "")[0][0], "0")

    def test_06_log_only_when_something_happened(self):
        zero = dict.fromkeys(COLS, 0)
        self.assertEqual(call("retention-log.sql", "all", "12", zero, "false"), [], "nada expurgado: não registra")
        self.assertEqual(len(call("retention-log.sql", "all", "1", dict(zero, messages=3), "false")), 1)
        self.assertEqual(len(call("retention-log.sql", "all", "12", zero, "true")), 1, "sobrou trabalho: registra")
        self.assertEqual(sql("SELECT string_agg(months::text || ':' || (counts->>'messages') || ':' || more, ',' ORDER BY id) FROM maintenance_runs"),
                         "12:3:false,12:0:true", "meses nunca abaixo de 12")

    def test_05_purged_content_never_comes_back(self):
        call("retention-purge.sql", "12", WS, "1000")
        # Releitura da API (mesma consulta da sincronização) e webhook atrasado tentam regravar o texto.
        msgs = [{"message_id": "M-OLD", "chat_id": "C1", "role": "user", "message_type": "TEXT", "text": "Meu telefone e 5511900000001",
                 "media": {"url": "x"}, "sent_at": "2025-01-01T00:00:00Z", "sequence": 1, "agent_id": None, "human_user_id": None, "has_error": False}]
        call("sync-messages-upsert.sql", WS, msgs, [], [])
        sql(f"UPDATE messages SET text = 'regravado', referral = '{{}}', purged_at = NULL WHERE workspace_id = '{WS}' AND message_id = 'M-OLD'")
        self.assertEqual(sql(f"SELECT text IS NULL, media IS NULL, referral IS NULL, purged_at IS NOT NULL, sequence FROM messages "
                             f"WHERE workspace_id = '{WS}' AND message_id = 'M-OLD'"), "t|t|t|t|1",
                         "conteúdo expurgado não volta; o resto (sequência) atualiza")


if __name__ == "__main__":
    unittest.main(verbosity=2)
