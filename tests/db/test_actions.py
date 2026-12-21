"""Testes da migração 0005_external_actions e das consultas SQL das ações externas (D-047, D-056).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_actions.
As consultas são as mesmas embutidas em GPTM | CORE | SAIDA | ALERTA e GPTM | CORE | ACAO | EXECUTOR,
executadas com PREPARE/EXECUTE. Dados fictícios. Uso: python -I tests/db/test_actions.py
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import threading
import time
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import psql  # noqa: E402

TEST_DB = "gptm_intel_test_actions"
WS, OTHER_WS = "WSACAOTESTE", "WSACAOOUTRO"
SQL_DIR = REPO / "workflows" / "core" / "sql"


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


def prepared(name: str, *params) -> str:
    query = (SQL_DIR / name).read_text(encoding="utf-8").strip().rstrip(";")
    args = f"({', '.join(lit(p) for p in params)})" if params else ""
    return f"PREPARE s AS {query};\nEXECUTE s{args};\nDEALLOCATE s;"


def call(name: str, *params) -> list[list[str]]:
    out = sql(prepared(name, *params))
    return [line.split("|") for line in out.splitlines() if line]


def client_query() -> str:
    """Consulta do node "Buscar cliente no cadastro" do GPTM | CORE | GPTMAKER | CLIENTE (marca 'sending')."""
    w = json.loads((REPO / "workflows" / "core" / "templates" / "gptm-core-gptmaker-cliente.json").read_text(encoding="utf-8"))
    return next(n for n in w["nodes"] if n["name"] == "Buscar cliente no cadastro")["parameters"]["query"].strip().rstrip(";")


def client_lookup(ws: str, action_id: str, token: str) -> dict | None:
    out = sql(f"PREPARE c AS {client_query()};\nEXECUTE c({lit(ws)}, {lit(action_id)}, {lit(token)});\nDEALLOCATE c;")
    line = [l for l in out.splitlines() if l][0].split("|")
    return json.loads(line[-1]) if line[-1] else None


def alert(key: str, ws: str = WS, phone: str = "5511900000002") -> dict:
    return {"workspace_id": ws, "action_type": "alert", "source": "core:teste", "idempotency_key": f"alert:core:teste:{key}:{phone}",
            "payload": {"method": "POST", "path": "/v2/channel/CH1/start-conversation", "body": {"phone": phone, "message": "x"}},
            "summary": "x", "requires_approval": False, "expires_minutes": 120}


def message(key: str, ws: str = WS) -> dict:
    return {"workspace_id": ws, "action_type": "send_message", "source": "a2:teste", "idempotency_key": f"msg:{key}",
            "payload": {"method": "POST", "path": "/v2/chat/C1/send-message", "body": {"message": "Olá"}},
            "summary": "Olá", "requires_approval": True, "expires_minutes": 4320}


def config(**alerts) -> str:
    return json.dumps({"shadow_mode": True, "analysis": {}, "alerts": dict({"provider": "gptmaker"}, **alerts),
                       "sheets": {}, "crm": {}, "rules": {}})


class ActionsTest(unittest.TestCase):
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
        sql("TRUNCATE external_actions, tenant_configs, tenants CASCADE;")
        sql(f"""INSERT INTO tenants (workspace_id, name) VALUES ('{WS}', 'Cliente ficticio'), ('{OTHER_WS}', 'Outro');
                INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES
                  ('{WS}', 1, true, {lit(config(max_per_hour=3))}, 'teste'), ('{OTHER_WS}', 1, true, {lit(config())}, 'teste');""")

    def status(self, where: str = "true") -> list[list[str]]:
        out = sql(f"SELECT id, action_type, status, coalesce(approved_by, '') FROM external_actions WHERE {where} ORDER BY id")
        return [line.split("|") for line in out.splitlines() if line]

    def check(self, action_id: str) -> str:
        return sql(f"SELECT left(payload_hash, 8) FROM external_actions WHERE id = {action_id}")

    def test_01_migration_down_and_up(self):
        ups = [p.name for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql")]
        later = len([n for n in ups if n >= "0005"])
        self.assertEqual(run("db/migrate.py", "down", "--steps", str(later)).returncode, 0)
        self.assertEqual(sql("SELECT to_regclass('external_actions') IS NULL"), "t")
        self.assertEqual(run("db/migrate.py", "up").returncode, 0)
        self.assertEqual(sql("SELECT count(*) FROM schema_migrations"), str(len(ups)))
        out = sql("SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'external_actions' AND indexname NOT LIKE '%pkey' AND indexname NOT LIKE '%\\_retention'")  # retenção: exceção da D-059
        for line in out.splitlines():
            self.assertIn("(workspace_id", line.split("|")[1], line)
        # Só alerta dispensa aprovação; aprovada sem responsável é recusada pelo banco.
        self.setUp()
        with self.assertRaises(Exception):
            sql(f"""INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash,
                    requires_approval, status, expires_at) VALUES ('{WS}', 'send_message', 'x', 'k', '{{"method":1,"path":1,"body":1}}',
                    repeat('a', 64), false, 'pending_approval', now())""")
        with self.assertRaises(Exception):
            sql(f"""INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash,
                    requires_approval, status, expires_at) VALUES ('{WS}', 'send_message', 'x', 'k', '{{"method":1,"path":1,"body":1}}',
                    repeat('a', 64), true, 'approved', now())""")

    def test_02_create_is_idempotent(self):
        rows = call("action-create.sql", [alert("a1"), message("m1"), alert("a1")])
        self.assertEqual([r[0] for r in rows], ["1", "2", "3"])
        self.assertEqual([(r[4], r[5]) for r in rows], [("approved", "t"), ("pending_approval", "t"), ("approved", "f")])
        self.assertEqual(rows[0][3], rows[2][3], "mesma chave no mesmo lote: uma ação")
        again = call("action-create.sql", [alert("a1"), message("m1")])
        self.assertEqual([(r[3], r[4], r[5]) for r in again], [(rows[0][3], "approved", "f"), (rows[1][3], "pending_approval", "f")])
        self.assertEqual(self.status(), [[rows[0][3], "alert", "approved", "policy:alert"], [rows[1][3], "send_message", "pending_approval", ""]])
        self.assertEqual(sql("SELECT payload_hash = encode(sha256(convert_to(payload::text, 'UTF8')), 'hex') FROM external_actions LIMIT 1"), "t")
        # Mesma chave em outro cliente é outra ação; cliente pausado não cria nada.
        self.assertEqual(call("action-create.sql", [alert("a1", ws=OTHER_WS)])[0][5], "t")
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{OTHER_WS}'")
        self.assertEqual(call("action-create.sql", [alert("a2", ws=OTHER_WS)])[0][3:6], ["", "", "f"])

    def test_03_alert_rate_limit(self):
        rows = call("action-create.sql", [alert(f"r{i}") for i in range(4)])
        self.assertEqual([r[4] for r in rows], ["approved", "approved", "approved", "suppressed"], "limite 3 por hora")
        self.assertEqual(call("action-create.sql", [alert("r9")])[0][4], "suppressed")
        self.assertEqual(call("action-create.sql", [message("m1")])[0][4], "pending_approval", "limite é só de alertas")
        self.assertEqual(call("action-create.sql", [alert("r1", ws=OTHER_WS)])[0][4], "approved", "limite por cliente")

    def test_04_decisions_need_matching_check_and_pending(self):
        ids = [r[3] for r in call("action-create.sql", [message("m1"), message("m2"), message("m3"), alert("a1")])]
        m1, m2, m3, a1 = ids
        decisions = [
            {"workspace_id": WS, "action_id": int(m1), "check": self.check(m1), "decision": "approve", "approver": "Gabriel", "note": "ok"},
            {"workspace_id": WS, "action_id": int(m2), "check": self.check(m2), "decision": "reject", "approver": "Gabriel", "note": ""},
            {"workspace_id": WS, "action_id": int(m3), "check": "00000000", "decision": "approve", "approver": "G", "note": ""},
            {"workspace_id": OTHER_WS, "action_id": int(m3), "check": self.check(m3), "decision": "approve", "approver": "G", "note": ""},
            {"workspace_id": WS, "action_id": int(a1), "check": self.check(a1), "decision": "reject", "approver": "G", "note": ""},
            {"workspace_id": WS, "action_id": 999, "check": "00000000", "decision": "approve", "approver": "G", "note": ""},
        ]
        out = {(r[0], r[1]): r for r in call("action-decide.sql", decisions)}
        self.assertEqual(out[(m1, WS)][3:5], ["approved", ""])
        self.assertEqual(out[(m2, WS)][3:5], ["rejected", ""])
        self.assertEqual(out[(m3, WS)][3:5], ["", "check_mismatch"])
        self.assertEqual(out[(m3, OTHER_WS)][3:5], ["", "not_found"], "nunca decide ação de outro cliente")
        self.assertEqual(out[(a1, WS)][3:5], ["", "not_pending:approved"])
        self.assertEqual(out[("999", WS)][3:5], ["", "not_found"])
        self.assertEqual(self.status(f"id IN ({m1}, {m2}, {m3})"),
                         [[m1, "send_message", "approved", "Gabriel"], [m2, "send_message", "rejected", "Gabriel"], [m3, "send_message", "pending_approval", ""]])
        # Leitura repetida da planilha: nada muda.
        again = call("action-decide.sql", decisions[:2])
        self.assertEqual([r[4] for r in again], ["not_pending:approved", "not_pending:rejected"])
        # Vencida não é aprovada.
        sql(f"UPDATE external_actions SET expires_at = now() - interval '1 minute' WHERE id = {m3}")
        self.assertEqual(call("action-decide.sql", [dict(decisions[2], check=self.check(m3))])[0][4], "expired")

    def test_05_claim_runs_once_even_with_two_executors(self):
        ids = [r[3] for r in call("action-create.sql", [alert("c1"), alert("c2"), alert("c3"), message("m1")])]
        results: dict[int, str] = {}

        def worker(n: int):
            results[n] = psql(f"BEGIN;\n{prepared('action-claim.sql', '2', None)}\nSELECT pg_sleep(2);\nCOMMIT;", db=TEST_DB)

        threads = [threading.Thread(target=worker, args=(n,)) for n in range(2)]
        threads[0].start()
        time.sleep(0.7)
        threads[1].start()
        for t in threads:
            t.join()
        got = [[line.split("|")[0] for line in results[n].splitlines() if "|" in line] for n in range(2)]
        self.assertEqual(len(got[0]), 2)
        self.assertEqual(len(got[1]), 1, "o segundo pula as travadas e pega a restante")
        self.assertEqual(set(got[0]) & set(got[1]), set())
        self.assertEqual(sorted(got[0] + got[1]), sorted(ids[:3]), "mensagem pendente de aprovação nunca é reivindicada")
        self.assertEqual(call("action-claim.sql", "10", None), [], "nada aprovado sobrando")
        self.assertEqual(sql("SELECT count(*) FROM external_actions WHERE status = 'executing' AND attempts = 1"), "3")

    def test_06_finish_once_expire_and_uncertain(self):
        sql(f"UPDATE tenant_configs SET config = jsonb_set(config, '{{alerts,max_per_hour}}', '20') WHERE workspace_id = '{WS}'")
        ids = [r[3] for r in call("action-create.sql", [alert("f1"), alert("f2"), alert("f3"), alert("f4")])]
        claimed = [r[0] for r in call("action-claim.sql", "3", None)]
        self.assertEqual(claimed, ids[:3])
        outcomes = [{"action_id": int(ids[0]), "outcome": "executed", "result": {"status": 200, "success": True}, "error": None},
                    {"action_id": int(ids[1]), "outcome": "failed", "result": {"status": 400}, "error": "http_error: x"},
                    {"action_id": int(ids[2]), "outcome": "retry", "result": None, "error": "x"}]
        row = call("action-finish.sql", outcomes[:2])[0]
        self.assertEqual(row[:5], ["2", "1", "1", "0", "0"])
        self.assertEqual([p["action_id"] for p in json.loads(row[5])], [int(ids[1])])
        again = call("action-finish.sql", outcomes[:2])[0]
        self.assertEqual(again[:5], ["0", "0", "0", "0", "2"], "gravar de novo não muda nada e é avisado")
        self.assertEqual({p["outcome"] for p in json.loads(again[5])}, {"not_recorded"})
        # Envio começou (cliente marcou 'sending').
        sql(f"UPDATE external_actions SET status = 'sending' WHERE id = {ids[2]}")
        self.assertEqual(sql(f"SELECT status, executed_at IS NOT NULL, locked_until IS NULL FROM external_actions WHERE id = {ids[0]}"), "executed|t|t")
        # Execução interrompida (trava vencida): incerta, nunca volta para a fila sozinha.
        sql(f"UPDATE external_actions SET locked_until = now() - interval '1 minute' WHERE id = {ids[2]}")
        # Aprovada que passou do prazo: vencida.
        sql(f"UPDATE external_actions SET expires_at = now() - interval '1 minute' WHERE id = {ids[3]}")
        row = call("action-expire.sql", None)[0]
        self.assertEqual(row[:3], ["1", "0", "1"])
        self.assertEqual([(p["action_id"], p["outcome"]) for p in json.loads(row[3])], [(int(ids[2]), "uncertain")])
        self.assertEqual([r[2] for r in self.status()], ["executed", "failed", "uncertain", "expired"])
        self.assertEqual(call("action-claim.sql", "10", None), [])
        self.assertEqual(call("action-expire.sql", None)[0][:3], ["0", "0", "0"])
        # O resultado que chega depois da trava vencida vale mais que a dúvida; incerto sobre incerto não muda.
        self.assertEqual(call("action-finish.sql", [dict(outcomes[2], outcome="uncertain")])[0][0], "0")
        self.assertEqual(call("action-finish.sql", [dict(outcomes[2], outcome="executed", result={"status": 200})])[0][:2], ["1", "1"])

    def test_08_unsent_stuck_returns_to_queue_then_fails(self):
        aid = call("action-create.sql", [alert("u1")])[0][3]
        for attempt in range(1, 4):
            self.assertEqual([r[0] for r in call("action-claim.sql", "10", WS)], [aid])
            sql(f"UPDATE external_actions SET locked_until = now() - interval '1 second' WHERE id = {aid}")
            row = call("action-expire.sql", WS)[0]
            if attempt < 3:
                self.assertEqual(row[:3], ["0", "1", "0"], "nunca chegou a 'sending': volta para a fila")
        self.assertEqual(row[:3], ["0", "0", "0"])
        self.assertEqual(json.loads(row[3])[0]["outcome"], "failed")
        self.assertEqual(self.status(f"id = {aid}")[0][2], "failed")

    def test_09_client_marks_sending_once(self):
        sql(f"INSERT INTO chats (workspace_id, chat_id, agent_id, chat_type) VALUES ('{WS}', 'C1', 'AG', 'Z_API')")
        aid = call("action-create.sql", [alert("s1")])[0][3]
        token = call("action-claim.sql", "10", WS)[0][4]
        self.assertIsNone(client_lookup(WS, aid, "token-errado"), "token de outra reivindicação não vence")
        self.assertIsNone(client_lookup(OTHER_WS, aid, token), "outro workspace não vence")
        won = client_lookup(WS, aid, token)
        self.assertEqual((won["id"], won["won"], won["payload"]["body"]["phone"]), (int(aid), True, "5511900000002"))
        self.assertIsNone(client_lookup(WS, aid, token), "segunda chamada com o mesmo token não vence: nunca envia duas vezes")
        self.assertEqual(self.status(f"id = {aid}")[0][2], "sending")
        self.assertEqual(sql("SELECT count(*) FROM external_actions WHERE status = 'sending'"), "1")
        # Leitura comum (sem ação) não marca nada.
        self.assertEqual(sql(f"PREPARE c AS {client_query()};\nEXECUTE c('{WS}', '0', '');\nDEALLOCATE c;").split("|")[0], "active")
        # Mensagem: chat do próprio workspace é reconhecido; de outro, não.
        m = call("action-create.sql", [message("m1"), dict(message("m2"), payload={"method": "POST", "path": "/v2/chat/C9/send-message", "body": {"message": "x"}})])
        for r in m:
            call("action-decide.sql", [{"workspace_id": WS, "action_id": int(r[3]), "check": self.check(r[3]), "decision": "approve", "approver": "G", "note": ""}])
        claimed = {r[0]: r[4] for r in call("action-claim.sql", "10", WS)}
        self.assertTrue(client_lookup(WS, m[0][3], claimed[m[0][3]])["chat_known"])
        self.assertFalse(client_lookup(WS, m[1][3], claimed[m[1][3]])["chat_known"])
        self.assertTrue(client_lookup(WS, m[0][3], "x") is None)

    def test_10_policy_approval_only_for_alerts_and_reject_wins(self):
        with self.assertRaises(Exception):
            sql(f"""INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash,
                    requires_approval, status, approved_by, approved_at, expires_at) VALUES ('{WS}', 'send_message', 'x', 'k',
                    '{{"method":1,"path":1,"body":1}}', repeat('a', 64), true, 'approved', 'policy:alert', now(), now())""")
        mid = call("action-create.sql", [message("m1")])[0][3]
        chk = self.check(mid)
        out = call("action-decide.sql", [
            {"workspace_id": WS, "action_id": int(mid), "check": chk, "decision": "approve", "approver": "policy:alert", "note": ""}])
        self.assertEqual(out, [], "responsável 'policy:' é ignorado")
        out = call("action-decide.sql", [
            {"workspace_id": WS, "action_id": int(mid), "check": chk, "decision": "approve", "approver": "A", "note": ""},
            {"workspace_id": WS, "action_id": int(mid), "check": chk, "decision": "reject", "approver": "B", "note": ""}])
        self.assertEqual(out[0][3], "rejected", "duas decisões para a mesma ação: vale a rejeição")

    def test_07_paused_tenant_not_claimed(self):
        call("action-create.sql", [alert("p1"), alert("p1", ws=OTHER_WS)])
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{OTHER_WS}'")
        claimed = call("action-claim.sql", "10", None)
        self.assertEqual([r[1] for r in claimed], [WS])


if __name__ == "__main__":
    unittest.main(verbosity=2)
