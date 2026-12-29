"""Testes das consultas da planilha: approval-queue.sql e sheet-failures-new.sql, junto com action-decide.sql (D-070).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_sheets. Dados fictícios.
As consultas são as mesmas embutidas em GPTM | CORE | APROVACAO | LEITURA e CREDITOS | RELATORIO.
Uso: python -I tests/db/test_sheets.py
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

TEST_DB = "gptm_intel_test_sheets"
WS, OTHER, NOSHEET, PAUSED = "WSPLA1", "WSPLA2", "WSPLA3", "WSPLA4"
SQL_DIR = REPO / "workflows" / "core" / "sql"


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
    return [line.split("|", 1) if name == "approval-queue.sql" else line.split("|") for line in out.splitlines() if line]


def queue(scope: str | None = None) -> dict[str, list[dict]]:
    return {ws: json.loads(actions) for ws, actions in call("approval-queue.sql", scope)}


def config(spreadsheet: str | None) -> str:
    return json.dumps({"shadow_mode": True, "analysis": {}, "alerts": {}, "sheets": {"spreadsheet_id": spreadsheet}, "crm": {}, "rules": {}})


def message(key: str, ws: str = WS, chat: str = "CH1-5511900000001") -> dict:
    return {"workspace_id": ws, "action_type": "send_message", "source": "a2:teste", "idempotency_key": f"msg:{key}",
            "payload": {"method": "POST", "path": f"/v2/chat/{chat}/send-message", "body": {"message": f"Olá {key}"}},
            "summary": "Olá", "requires_approval": True, "expires_minutes": 4320}


def alert(key: str) -> dict:
    return {"workspace_id": WS, "action_type": "alert", "source": "core:teste", "idempotency_key": f"alert:{key}",
            "payload": {"method": "POST", "path": "/v2/channel/CH1/start-conversation", "body": {"phone": "5511900000002", "message": "x"}},
            "summary": "x", "requires_approval": False, "expires_minutes": 120}


def create(*actions: dict) -> list[str]:
    return [r[3] for r in call("action-create.sql", list(actions))]


class SheetsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        result = subprocess.run([sys.executable, "-I", "db/migrate.py", "up", "--db", TEST_DB], cwd=REPO, capture_output=True, text=True, encoding="utf-8")
        assert result.returncode == 0, result.stderr

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE external_actions, processing_failures, chats, contacts, tenant_configs, tenants CASCADE;")
        for ws, sheet, status in ((WS, "planilha-1", "active"), (OTHER, "planilha-2", "active"), (NOSHEET, None, "active"), (PAUSED, "planilha-4", "active")):
            sql(f"INSERT INTO tenants (workspace_id, name, status) VALUES ('{ws}', 'Ficticio', '{status}');"
                f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{ws}', 1, true, {lit(config(sheet))}, 'teste');")
        # Mesmo chat_id em dois clientes, com contatos diferentes.
        sql(f"""INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{WS}', 'C1', 'Contato Um', '5511900000001'), ('{OTHER}', 'C1', 'Contato Dois', '5511900009999');
                INSERT INTO chats (workspace_id, chat_id, contact_id, chat_type) VALUES ('{WS}', 'CH1-5511900000001', 'C1', 'Z_API'), ('{OTHER}', 'CH1-5511900000001', 'C1', 'Z_API');""")

    def test_01_queue_has_what_the_person_must_see(self):
        mid, aid = create(message("m1"), alert("a1"))
        q = queue()
        self.assertEqual(sorted(q), [WS, OTHER, PAUSED], "cliente sem planilha e sem pedido fica de fora")
        self.assertEqual([a["action_id"] for a in q[WS]], [int(mid)], "alerta automático não vai para aprovação")
        a = q[WS][0]
        self.assertEqual((a["body"]["message"], a["contact_name"], a["chat_tail"], a["overdue"], a["status"]), ("Olá m1", "Contato Um", "0001", False, "pending_approval"))
        self.assertEqual(a["check"], sql(f"SELECT left(payload_hash, 8) FROM external_actions WHERE id = {mid}"))
        self.assertNotIn("5511900000001", json.dumps(q), "telefone inteiro e caminho do pedido não saem na consulta")
        self.assertEqual(q[OTHER], [])

    def test_02_isolation_and_scope(self):
        create(message("m1"), message("m1", ws=OTHER))
        q = queue()
        self.assertEqual((len(q[WS]), len(q[OTHER])), (1, 1))
        self.assertEqual(q[OTHER][0]["contact_name"], "Contato Dois")
        self.assertEqual(list(queue(WS)), [WS])
        # Código e id do cliente 1 não decidem nada em nome do cliente 2.
        a = q[WS][0]
        out = call("action-decide.sql", [{"workspace_id": OTHER, "action_id": a["action_id"], "check": a["check"], "decision": "approve", "approver": "P", "note": ""}])
        self.assertEqual(out[0][4], "not_found")

    def test_03_without_sheet_only_while_something_waits(self):
        mid = create(message("m1", ws=NOSHEET))[0]
        self.assertIn(NOSHEET, queue(), "pedido sem planilha precisa virar falha registrada, não silêncio")
        sql(f"UPDATE external_actions SET status = 'expired' WHERE id = {mid}")
        self.assertNotIn(NOSHEET, queue())
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{PAUSED}'")
        self.assertNotIn(PAUSED, queue())

    def test_04_rows_leave_after_30_days_and_when_purged(self):
        ids = create(*[message(f"m{i}") for i in range(4)])
        sql(f"UPDATE external_actions SET status = 'rejected', updated_at = now() - interval '29 days' WHERE id = {ids[0]};"
            f"UPDATE external_actions SET status = 'expired', updated_at = now() - interval '31 days' WHERE id = {ids[1]};"
            f"UPDATE external_actions SET status = 'rejected', purged_at = now() WHERE id = {ids[2]};"
            f"UPDATE external_actions SET updated_at = now() - interval '40 days' WHERE id = {ids[3]};")
        self.assertEqual([a["action_id"] for a in queue(WS)[WS]], [int(ids[0]), int(ids[3])], "em aberto fica, por mais antiga que seja")

    def test_05_limit_keeps_open_ones(self):
        first = create(message("aberta"))[0]
        sql(f"""INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, requires_approval, status, expires_at)
                SELECT '{WS}', 'send_message', 'a2:teste', 'lote:' || g, '{{"method": "POST", "path": "/x", "body": {{}}}}', repeat('a', 64), true, 'rejected', now() FROM generate_series(1, 600) g""")
        ids = [a["action_id"] for a in queue(WS)[WS]]
        self.assertEqual(len(ids), 500)
        self.assertIn(int(first), ids)

    def test_06_decision_read_twice_applies_once(self):
        create(message("m1"))
        a = queue(WS)[WS][0]
        d = [{"workspace_id": WS, "action_id": a["action_id"], "check": a["check"], "decision": "approve", "approver": "Pessoa", "note": ""}]
        self.assertEqual(call("action-decide.sql", d)[0][3], "approved")
        at = sql("SELECT approved_at FROM external_actions")
        self.assertEqual(call("action-decide.sql", d)[0][4], "not_pending:approved")
        self.assertEqual(sql("SELECT approved_at FROM external_actions"), at)
        self.assertEqual(queue(WS)[WS][0]["approved_by"], "Pessoa")

    def test_07_same_failure_once_per_hour(self):
        event = {"workspace_id": WS, "execution": {"id": f"sheets:{WS}:approvals:google_auth:2026-12-29T12"}}
        later = {"workspace_id": WS, "execution": {"id": f"sheets:{WS}:approvals:google_auth:2026-12-29T13"}}
        self.assertEqual(len(call("sheet-failures-new.sql", [event])), 1)
        sql(f"INSERT INTO processing_failures (workflow, error_class, error_message, input_ref, workspace_id) VALUES ('W', 'permanent', 'x', 'execution:{event['execution']['id']}', '{WS}')")
        got = call("sheet-failures-new.sql", [event, later])
        self.assertEqual([json.loads(r[0])["execution"]["id"] for r in got], [later["execution"]["id"]])


if __name__ == "__main__":
    unittest.main(verbosity=2)
