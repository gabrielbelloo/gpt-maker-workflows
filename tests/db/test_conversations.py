"""Testes da migração 0002_conversations e das consultas SQL da sincronização (workflows/core/sql/).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_conv.
As consultas são as mesmas embutidas nos workflows, executadas com PREPARE/EXECUTE. Dados fictícios.
Uso: python -I tests/db/test_conversations.py
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import PgError, psql  # noqa: E402

TEST_DB = "gptm_intel_test_conv"
WS = "3FD62463B3B6203B7502DAA342B74000"  # sandbox (seed 0001: agente analista)
ANALYST = "3FD7854EF6F140CDD83C36C26FA740BB"
OTHER_WS = "WSFICTICIOOUTRO"
SQL_DIR = REPO / "workflows" / "core" / "sql"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", *args, "--db", TEST_DB], cwd=REPO,
                          capture_output=True, text=True, encoding="utf-8")


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(value) -> str:
    """Literal SQL seguro para os testes (dollar quoting com marcador que não aparece no texto)."""
    if value is None:
        return "NULL"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    assert "$q$" not in text
    return f"$q${text}$q$"


def call(name: str, *params) -> list[list[str]]:
    query = (SQL_DIR / name).read_text(encoding="utf-8").strip().rstrip(";")
    out = sql(f"PREPARE s AS {query};\nEXECUTE s({', '.join(lit(p) for p in params)});")
    return [line.split("|") for line in out.splitlines() if line]


def iso(ms: int) -> str:
    import datetime as dt
    return dt.datetime.fromtimestamp(ms / 1000, tz=dt.timezone.utc).isoformat().replace("+00:00", "Z")


def chat(chat_id, agent, time_ms, **extra):
    row = {"chat_id": chat_id, "context_id": None, "agent_id": agent, "channel_id": "CH1", "contact_id": "K1",
           "chat_type": "Z_API", "human_talk": False, "finished": False, "created_at": iso(1000),
           "last_message_at": iso(time_ms), "last_message_id": f"last-{time_ms}"}
    row.update(extra)
    return row


class ConversationsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        for args in (("db/migrate.py", "up"), ("db/seed.py", "0001_sandbox_tenant.sql")):
            result = run(*args)
            assert result.returncode == 0, result.stderr
        sql(f"INSERT INTO tenants (workspace_id, name) VALUES ('{OTHER_WS}', 'Outro cliente ficticio');")

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def upsert(self, ws=WS, agents=(), channels=(), contacts=(), interactions=(), chats=()):
        return call("sync-upsert.sql", ws, list(agents), list(channels), list(contacts), list(interactions), list(chats))

    def test_migration_down_and_up(self):
        later = len([p for p in (REPO / "db" / "migrations").glob("*.sql")
                     if not p.name.endswith(".down.sql") and p.name >= "0002"])
        self.assertEqual(run("db/migrate.py", "down", "--steps", str(later)).returncode, 0)
        self.assertEqual(sql("SELECT to_regclass('messages') IS NULL"), "t")
        self.assertEqual(run("db/migrate.py", "up").returncode, 0)
        self.assertEqual(sql("SELECT to_regclass('messages') IS NOT NULL"), "t")

    def test_upsert_is_idempotent_and_marks_synthetic(self):
        agents = [{"agent_id": ANALYST, "name": "Analista", "agent_type": "SUPPORT", "api_status": "ACTIVE"},
                  {"agent_id": "AGREAL", "name": "Vendas", "agent_type": "SALE", "api_status": "ACTIVE"}]
        chats = [chat("C-real", "AGREAL", 5000), chat("C-analista", ANALYST, 5000),
                 chat(f"public-api-{'A' * 32}-gptm-lab-1", "AGREAL", 5000, context_id="gptm-lab-1", chat_type="API")]
        interactions = [{"interaction_id": "I1", "chat_id": "C-real", "status": "RUNNING", "start_at": iso(2000)}]
        first = self.upsert(agents=agents, chats=chats, interactions=interactions)
        second = self.upsert(agents=agents, chats=chats, interactions=interactions)
        self.assertEqual(first, second)
        ids = "('C-real', 'C-analista', 'public-api-" + "A" * 32 + "-gptm-lab-1')"
        self.assertEqual(sql(f"SELECT count(*) FROM chats WHERE workspace_id = '{WS}' AND chat_id IN {ids}"), "3")
        self.assertEqual(sql(f"SELECT string_agg(chat_id || ':' || is_synthetic, ',' ORDER BY chat_id) FROM chats WHERE workspace_id = '{WS}' AND chat_id IN {ids}"),
                         "C-analista:true,C-real:false,public-api-" + "A" * 32 + "-gptm-lab-1:true")
        # Papel definido pelo projeto não é sobrescrito pela API.
        self.assertEqual(sql(f"SELECT role FROM agents WHERE agent_id = '{ANALYST}'"), "analyst")
        self.assertEqual(sql("SELECT role FROM agents WHERE agent_id = 'AGREAL'"), "analyzed")
        # Status do atendimento é atualizado.
        self.upsert(interactions=[{"interaction_id": "I1", "chat_id": "C-real", "status": "RESOLVED", "start_at": iso(2000),
                                   "resolved_at": iso(3000)}])
        self.assertEqual(sql("SELECT status FROM interactions WHERE interaction_id = 'I1'"), "RESOLVED")

    def test_contact_merge_keeps_known_values(self):
        self.upsert(contacts=[{"contact_id": "KM", "name": "Fulano", "phone_e164": "+5511900000000", "email": None,
                               "first_seen_at": iso(5000), "last_seen_at": iso(6000)}])
        self.upsert(contacts=[{"contact_id": "KM", "name": None, "phone_e164": None, "email": "fulano@exemplo.com",
                               "first_seen_at": iso(1000), "last_seen_at": iso(2000)}])
        self.assertEqual(sql("SELECT name, phone_e164, email, extract(epoch FROM first_seen_at)::int, extract(epoch FROM last_seen_at)::int "
                             "FROM contacts WHERE contact_id = 'KM'"), "Fulano|+5511900000000|fulano@exemplo.com|1|6")

    def test_out_of_order_chat_never_goes_back(self):
        self.upsert(chats=[chat("C-ord", "AGREAL", 9000)])
        self.upsert(chats=[chat("C-ord", "AGREAL", 4000)])
        self.assertEqual(sql("SELECT extract(epoch FROM last_message_at)::int, last_message_id FROM chats WHERE chat_id = 'C-ord'"), "9|last-9000")

    def test_pending_chats_and_messages(self):
        self.upsert(chats=[chat("C-msg", "AGREAL", 60000)])
        pending = {r[0]: r for r in call("sync-pending-chats.sql", WS, "1000")}
        self.assertIn("C-msg", pending)
        self.assertEqual(pending["C-msg"][1:], ["60000", ""])  # synced_through_ms, messages_synced_ms
        msgs = [{"message_id": "M1", "chat_id": "C-msg", "role": "user", "message_type": "TEXT", "text": "oi", "media": None,
                 "sent_at": iso(50000), "sequence": 1, "agent_id": None, "human_user_id": None, "has_error": False},
                {"message_id": "M2", "chat_id": "C-msg", "role": "assistant", "message_type": "TEXT", "text": "olá",
                 "media": {"imageUrl": "https://exemplo.invalid/x.png"}, "sent_at": iso(60000), "sequence": 2,
                 "agent_id": "AGREAL", "human_user_id": None, "has_error": False}]
        done = [{"chat_id": "C-msg", "synced_through": iso(60000)}]
        self.assertEqual(call("sync-messages-upsert.sql", WS, msgs, done, []), [["2", "1", "0"]])
        self.assertEqual(call("sync-messages-upsert.sql", WS, msgs, done, []), [["2", "1", "0"]])
        self.assertEqual(sql("SELECT count(*) FROM messages WHERE chat_id = 'C-msg'"), "2")
        self.assertNotIn("C-msg", {r[0] for r in call("sync-pending-chats.sql", WS, "1000")})
        # Nova atividade no chat: volta a ficar pendente, a partir da última sincronização.
        self.upsert(chats=[chat("C-msg", "AGREAL", 90000)])
        again = {r[0]: r for r in call("sync-pending-chats.sql", WS, "1000")}
        self.assertEqual(again["C-msg"][1:], ["90000", "60000"])
        # Mensagem vinda de webhook mantém origem e campos de anúncio.
        sql(f"INSERT INTO messages (workspace_id, message_id, chat_id, from_ad, referral, source) "
            f"VALUES ('{WS}', 'M-hook', 'C-msg', true, '{{\"source\":\"ad\"}}', 'webhook')")
        call("sync-messages-upsert.sql", WS, [dict(msgs[0], message_id="M-hook", text="veio do anúncio")], [], [])
        self.assertEqual(sql("SELECT source, from_ad, referral->>'source', text FROM messages WHERE message_id = 'M-hook'"),
                         "webhook|t|ad|veio do anúncio")

    def test_failed_chats_back_off_and_recover(self):
        self.upsert(chats=[chat("C-bo", "AGREAL", 70000)])
        self.assertEqual(call("sync-messages-upsert.sql", WS, [], [], [{"chat_id": "C-bo"}]), [["0", "0", "1"]])
        self.assertEqual(sql("SELECT messages_sync_attempts, messages_sync_next_at BETWEEN now() + interval '59 minutes' AND now() + interval '61 minutes' "
                             "FROM chats WHERE chat_id = 'C-bo'"), "1|t")
        self.assertNotIn("C-bo", {r[0] for r in call("sync-pending-chats.sql", WS, "1000")})
        call("sync-messages-defer.sql", WS, [{"chat_id": "C-bo"}])
        self.assertEqual(sql("SELECT messages_sync_attempts, messages_sync_next_at > now() + interval '119 minutes' FROM chats WHERE chat_id = 'C-bo'"), "2|t")
        sql("UPDATE chats SET messages_sync_attempts = 20 WHERE chat_id = 'C-bo'")
        call("sync-messages-defer.sql", WS, [{"chat_id": "C-bo"}])
        self.assertEqual(sql("SELECT messages_sync_next_at <= now() + interval '24 hours' FROM chats WHERE chat_id = 'C-bo'"), "t")
        sql("UPDATE chats SET messages_sync_next_at = now() - interval '1 second' WHERE chat_id = 'C-bo'")
        self.assertIn("C-bo", {r[0] for r in call("sync-pending-chats.sql", WS, "1000")})
        call("sync-messages-upsert.sql", WS, [], [{"chat_id": "C-bo", "synced_through": iso(70000)}], [])
        self.assertEqual(sql("SELECT messages_sync_attempts, messages_sync_next_at IS NULL FROM chats WHERE chat_id = 'C-bo'"), "0|t")

    def test_chat_without_activity_date_is_synced_once(self):
        self.upsert(chats=[chat("C-semdata", "AGREAL", 1000, last_message_at=None)])
        row = [r for r in call("sync-pending-chats.sql", WS, "1000") if r[0] == "C-semdata"][0]
        self.assertEqual(row[1], "1000")  # usa created_at
        call("sync-messages-upsert.sql", WS, [], [{"chat_id": "C-semdata", "synced_through": iso(int(row[1]))}], [])
        self.assertNotIn("C-semdata", {r[0] for r in call("sync-pending-chats.sql", WS, "1000")})

    def test_null_from_api_keeps_known_values(self):
        self.upsert(chats=[chat("C-null", "AGREAL", 5000, human_talk=True, finished=True)])
        self.upsert(chats=[chat("C-null", "AGREAL", 6000, human_talk=None, finished=None, channel_id=None)])
        self.assertEqual(sql("SELECT human_talk, finished, channel_id FROM chats WHERE chat_id = 'C-null'"), "t|t|CH1")
        self.upsert(interactions=[{"interaction_id": "I-null", "status": "RESOLVED", "start_at": iso(1000), "resolved_at": iso(2000)}])
        self.upsert(interactions=[{"interaction_id": "I-null", "status": None, "start_at": iso(1000), "resolved_at": None}])
        self.assertEqual(sql("SELECT status, resolved_at IS NOT NULL FROM interactions WHERE interaction_id = 'I-null'"), "RESOLVED|t")

    def test_lock_allows_one_run_per_workspace(self):
        self.assertEqual(call("sync-lock.sql", OTHER_WS), [["t"]])
        self.assertEqual(call("sync-lock.sql", OTHER_WS), [])
        self.assertEqual(call("sync-lock.sql", WS), [["t"]])  # outro cliente não é afetado
        call("sync-unlock.sql", OTHER_WS)
        self.assertEqual(call("sync-lock.sql", OTHER_WS), [["t"]])
        call("sync-unlock.sql", OTHER_WS)
        call("sync-unlock.sql", WS)
        sql(f"UPDATE sync_locks SET locked_until = now() + interval '1 hour' WHERE workspace_id = '{OTHER_WS}'")
        sql(f"UPDATE sync_locks SET locked_until = now() - interval '1 second' WHERE workspace_id = '{OTHER_WS}'")
        self.assertEqual(call("sync-lock.sql", OTHER_WS), [["t"]], "trava expirada pode ser retomada")
        call("sync-unlock.sql", OTHER_WS)
        self.assertEqual(call("sync-lock.sql", "WS_NAO_CADASTRADO"), [])

    def test_watermarks_never_go_back_and_null_keeps(self):
        call("sync-watermarks.sql", WS, [{"resource": "chats", "last_seen_at": iso(9000)}])
        call("sync-watermarks.sql", WS, [{"resource": "chats", "last_seen_at": iso(1000)}, {"resource": "interactions", "last_seen_at": None}])
        self.assertEqual(sql(f"SELECT extract(epoch FROM last_seen_at)::int FROM sync_watermarks WHERE workspace_id = '{WS}' AND resource = 'chats'"), "9")
        state = call("sync-state.sql", WS)[0]
        self.assertEqual(state[0], "t")
        self.assertEqual(state[1], "9000")
        self.assertEqual(state[2], "")
        # Marca no futuro (relógio errado) não passa de agora.
        call("sync-watermarks.sql", WS, [{"resource": "chats", "last_seen_at": "2999-01-01T00:00:00Z"}])
        self.assertEqual(sql(f"SELECT last_seen_at <= now() FROM sync_watermarks WHERE workspace_id = '{WS}' AND resource = 'chats'"), "t")

    def test_state_reports_oldest_open_interaction(self):
        self.upsert(ws=OTHER_WS, interactions=[{"interaction_id": "IO1", "status": "WAITING", "start_at": iso(7000)},
                                               {"interaction_id": "IO2", "status": "RESOLVED", "start_at": iso(3000)},
                                               {"interaction_id": "IO3", "status": None, "start_at": iso(1000)},
                                               {"interaction_id": "IO4", "status": "DESCONHECIDO", "start_at": iso(2000)}])
        # Só RUNNING/WAITING contam como abertos (status nulo ou desconhecido não prende a janela).
        self.assertEqual(call("sync-state.sql", OTHER_WS)[0][3], "7000")
        self.assertEqual(call("sync-state.sql", "WS_NAO_CADASTRADO")[0][0], "")

    def test_isolation_between_workspaces(self):
        self.upsert(ws=OTHER_WS, chats=[chat("C-iso", "AGREAL", 5000)])
        self.upsert(chats=[chat("C-iso", "AGREAL", 8000)])
        self.assertEqual(sql("SELECT string_agg(workspace_id || ':' || extract(epoch FROM last_message_at)::int, ',' ORDER BY workspace_id) "
                             "FROM chats WHERE chat_id = 'C-iso'"), f"{WS}:8,{OTHER_WS}:5")
        other = [r for r in call("sync-pending-chats.sql", OTHER_WS, "1000") if r[0] == "C-iso"]
        self.assertEqual(other, [["C-iso", "5000", ""]])
        with self.assertRaises(PgError) as ctx:
            self.upsert(ws="WS_NAO_CADASTRADO", chats=[chat("C-x", "AGREAL", 1)])
        self.assertIn("foreign key", str(ctx.exception))

    def test_messages_text_retention_column_and_indexes(self):
        indexes = sql("SELECT string_agg(indexdef, E'\\n') FROM pg_indexes WHERE tablename IN ('contacts','chats','messages','interactions') "
                        "AND indexname NOT LIKE '%\\_retention'")  # varredura global da retenção: exceção da D-059
        for line in indexes.splitlines():
            self.assertRegex(line, r"\(workspace_id", line)


if __name__ == "__main__":
    unittest.main(verbosity=2)
