"""Testes da migração 0009 e das consultas da automação 14 (D-067).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_credits.
As consultas são as mesmas embutidas em GPTM | ESTRATEGICO | CREDITOS, executadas com PREPARE/EXECUTE.
Dados fictícios. Uso: python -I tests/db/test_credits.py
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

TEST_DB = "gptm_intel_test_credits"
SQL_DIR = REPO / "workflows" / "estrategico" / "sql"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", *args, "--db", TEST_DB], cwd=REPO,
                          capture_output=True, text=True, encoding="utf-8")


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(value) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    assert "$q$" not in text
    return f"$q${text}$q$"


def call(name: str, *params) -> list[dict]:
    query = (SQL_DIR / name).read_text(encoding="utf-8").strip().rstrip(";")
    # Resultado como JSON por linha, para não depender do separador.
    head = "\n".join(line for line in query.splitlines() if line.startswith("--"))
    body = "\n".join(line for line in query.splitlines() if not line.startswith("--"))
    if body.lstrip().upper().startswith("WITH"):
        cut = body.rindex("\nSELECT")
        wrapped = f"{head}\n{body[:cut]}, final AS ({body[cut:]}) SELECT row_to_json(final) FROM final"
    else:
        wrapped = f"{head}\nSELECT row_to_json(r) FROM ({body}\n) r"
    out = sql(f"PREPARE s AS {wrapped};\nEXECUTE s({', '.join(lit(p) for p in params)});\nDEALLOCATE s;")
    return [json.loads(line) for line in out.splitlines() if line.startswith("{")]


def usage(ws: str, day: str, credits: float, model: str = "M1", agent: str = "AG1") -> dict:
    return {"workspace_id": ws, "agent_id": agent, "day": day, "model": model, "credits": credits}


class CreditsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        result = run("db/migrate.py", "up")
        assert result.returncode == 0, result.stdout + result.stderr

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("""TRUNCATE tenants CASCADE;
            INSERT INTO tenants (workspace_id, name, status) VALUES ('WS1','Um','active'), ('WS2','Dois','active'), ('WS3','Parado','paused');
            INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES
              ('WS1', 1, true, '{"shadow_mode":true,"analysis":{},"alerts":{},"sheets":{},"crm":{},"rules":{"credits":{"anomaly_factor":3},"history_import_days":30}}', 't');
            INSERT INTO agents (workspace_id, agent_id, name, synced_at) VALUES ('WS1','AG1','Vendas',now()),
              ('WS1','AGOLD','Apagado',now() - interval '10 days'), ('WS2','AG1','Outro',now());""")

    def test_tenants(self):
        rows = {r["workspace_id"]: r for r in call("credits-tenants.sql", "")}
        self.assertEqual(sorted(rows), ["WS1", "WS2"], "só clientes ativos")
        self.assertEqual(rows["WS1"]["credit_rules"], {"anomaly_factor": 3})
        self.assertEqual(rows["WS1"]["history_import_days"], "30")
        self.assertIsNone(rows["WS2"]["credit_rules"])
        self.assertEqual(rows["WS1"]["agents"], [{"agent_id": "AG1", "last_fetched_day": None}], "agente sumido não é lido")
        call("credits-save.sql", [], [usage("WS1", "2026-12-20", 5)])
        today = sql("SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')")
        rows = {r["workspace_id"]: r for r in call("credits-tenants.sql", "")}
        self.assertEqual(rows["WS1"]["agents"][0]["last_fetched_day"], today)
        self.assertIsNone(rows["WS2"]["agents"][0]["last_fetched_day"], "mesmo agent_id em outro cliente não conta")
        self.assertEqual([r["workspace_id"] for r in call("credits-tenants.sql", "WS2")], ["WS2"])

    def test_agents_after_long_stop(self):
        """Computador desligado por dias: todos os agentes ficam com data antiga e continuam sendo lidos (visto em 2026-12-29)."""
        sql("UPDATE agents SET synced_at = synced_at - interval '6 days'")
        rows = {r["workspace_id"]: r for r in call("credits-tenants.sql", "")}
        self.assertEqual([a["agent_id"] for a in rows["WS1"]["agents"]], ["AG1"], "o apagado continua fora")
        self.assertEqual([a["agent_id"] for a in rows["WS2"]["agents"]], ["AG1"])

    def test_save_is_idempotent_and_updates(self):
        first = call("credits-save.sql", [{"workspace_id": "WS1", "credits": 100, "plan_status": "TRIAL"}],
                     [usage("WS1", "2026-12-20", 5), usage("WS1", "2026-12-20", 1.5, "M2")])
        self.assertEqual(first, [{"balances": 1, "usages": 2}])
        call("credits-save.sql", [{"workspace_id": "WS1", "credits": None, "plan_status": None}], [usage("WS1", "2026-12-20", 8)])
        self.assertEqual(sql("SELECT model, credits FROM daily_credit_usages ORDER BY model"), "M1|8\nM2|1.5")
        self.assertEqual(sql("SELECT count(*) FROM credit_balance_snapshots"), "2")
        self.assertEqual(call("credits-save.sql", [], []), [{"balances": 0, "usages": 0}])

    def test_negative_is_rejected(self):
        with self.assertRaises(Exception):
            call("credits-save.sql", [], [usage("WS1", "2026-12-20", -1)])

    def test_series(self):
        sql("""INSERT INTO daily_credit_usages (workspace_id, agent_id, day, model, credits) VALUES
              ('WS1','AG1',current_date - 1,'M1',10), ('WS1','AG1',current_date - 200,'M1',7), ('WS2','AG1',current_date - 1,'M1',99);
            INSERT INTO credit_balance_snapshots (workspace_id, taken_at, credits, plan_status) VALUES
              ('WS1', now() - interval '1 day', 500, 'TRIAL'), ('WS1', now(), 400, 'ACTIVE');""")
        rows = {r["workspace_id"]: r for r in call("credits-series.sql", "")}
        self.assertEqual(sorted(rows), ["WS1", "WS2"])
        self.assertEqual([(u["agent_name"], u["credits"]) for u in rows["WS1"]["usages"]], [("Vendas", 10)], "janela de 60 dias, só do cliente")
        self.assertEqual(rows["WS1"]["first_days"][0]["day"], sql("SELECT current_date - 200"))
        self.assertEqual((rows["WS1"]["balance"], rows["WS1"]["plan_status"]), (400, "ACTIVE"), "saldo mais recente")
        self.assertIsNone(rows["WS2"]["balance"])

    def test_down_and_up(self):
        steps = len([p for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql") and p.name >= "0009"])
        down = run("db/migrate.py", "down", "--steps", str(steps))
        self.assertEqual(down.returncode, 0, down.stdout + down.stderr)
        self.assertEqual(sql("SELECT to_regclass('daily_credit_usages') IS NULL"), "t")
        up = run("db/migrate.py", "up")
        self.assertEqual(up.returncode, 0, up.stdout + up.stderr)


if __name__ == "__main__":
    unittest.main()
