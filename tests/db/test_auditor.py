"""Testes do auditor de agentes (migração 0018, treinador/sql/audit-*.sql, analysis-schedule.sql, analysis-subjects.sql) (D-082).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_auditor_<pid>. Dados fictícios.
As consultas são as mesmas embutidas em GPTM | TREINADOR | AUDITOR | ANALISE e RECOMENDACOES.
Uso: python -I tests/db/test_auditor.py
"""
from __future__ import annotations

import concurrent.futures
import json
import os
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import PgError, psql  # noqa: E402

TEST_DB = f"gptm_intel_test_auditor_{os.getpid()}"
WS, OTHER = "WSAUD1", "WSAUD2"
CORE, TRE = (REPO / "workflows" / m / "sql" for m in ("core", "treinador"))
CONFIG = {"shadow_mode": True, "analysis": {"workspace_id": WS, "agent_id": "AN", "tasks": {"agent_audit": {"trigger": "agent_changed", "prompt_version": "v1"}}}, "alerts": {}, "sheets": {"spreadsheet_id": "ficticia"}, "crm": {}, "rules": {}}
ITEMS = [{"id": "training:T1", "type": "TREINAMENTO", "label": "Treinamento", "text": "Aberto às 9h."}, {"id": "behavior", "type": "COMPORTAMENTO", "label": "Comportamento", "text": "Diga que abrimos às 8h."}]


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(value) -> str:
    if value is None:
        return "NULL"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    assert "$q$" not in text
    return f"$q${text}$q$"


def statement(path: pathlib.Path, *params) -> str:
    query = path.read_text(encoding="utf-8").strip().rstrip(";")
    args = f"({', '.join(lit(p) for p in params)})" if params else ""
    return f"PREPARE s AS {query};\nEXECUTE s{args};\nDEALLOCATE s;"


def call(path: pathlib.Path, columns: str, *params) -> list[dict]:
    """Executa a consulta como o node Postgres faz (parâmetros à parte) e devolve as linhas como dicionários."""
    out = sql(f"\\pset null '~'\n{statement(path, *params)}")
    names = columns.split()
    return [dict(zip(names, line.split("|"))) for line in out.splitlines() if line.count("|") >= len(names) - 1]


def due(ws="", limit="30") -> list[str]:
    return [f"{r['ws']}:{r['agent']}" for r in call(TRE / "audit-due.sql", "ws agent name read_at", ws, limit)]


def finding(key="rule:a", **k) -> dict:
    return {"fingerprint": key, "kind": "config", "priority": "high", "finding": "Achado", "recommendation": "Corrija", "evidence": [], **k}


def now(hours=0) -> str:
    return sql(f"SELECT now() + interval '{hours} hours'")


def apply(payload, ws=WS) -> dict:
    return {k: int(v) for k, v in call(TRE / "audit-apply.sql", "checked consumed opened reopened gone", ws, payload)[0].items()}


def check(*findings, items=ITEMS, agent="AG", ws=WS, read=None, removed=False, unread=0) -> dict:
    """Uma verificação semanal, como o AUDITOR | ANALISE grava."""
    return apply({"agent_id": agent, "source": "rule", "read_at": read or now(), "snapshot": {"items": items, "coverage": {"unread": unread}, "removed": removed}, "findings": list(findings)}, ws)


def schedule() -> int:
    row = call(CORE / "analysis-schedule.sql", "conv resched inter opp agents")[0]
    return int(row["agents"])


def answered(output=None, agent="AG", ws=WS) -> int:
    """O job pendente do agente, analisado como o ANALISTA | EXECUTOR faria. Devolve o job."""
    return int(sql(f"WITH r AS (INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
                   f"VALUES ('{ws}', 'agent_audit', 'v1', '{ws}', 'AN', gen_random_uuid()::text, 1, true, true, {lit(output or {'findings': []})}::jsonb) RETURNING id) "
                   f"UPDATE analysis_jobs SET status = 'done', finished_at = now(), result_run_id = r.id FROM r WHERE workspace_id = '{ws}' AND subject_id = '{agent}' AND subject_type = 'agent' AND status = 'pending' RETURNING analysis_jobs.id").splitlines()[0])


def jobs(ws=WS) -> list[dict]:
    return call(TRE / "audit-jobs.sql", "ws job_id agent run_id read_at fresh output items coverage known rules", ws)


def ai(*findings, job=None, **k) -> dict:
    j = job or jobs()[0]
    return apply({"agent_id": j["agent"], "source": "ai", "read_at": j["read_at"], "job_id": int(j["job_id"]), "run_id": int(j["run_id"]), "fresh": j["fresh"] == "t", "findings": list(findings), **k})


def recs(ws=WS) -> str:
    return sql(f"SELECT string_agg(concat_ws(':', fingerprint, status) || CASE WHEN reopened_at IS NOT NULL THEN '+' ELSE '' END, ' ' ORDER BY fingerprint) FROM audit_recommendations WHERE workspace_id = '{ws}'")


def decide(*items, ws=WS) -> list[str]:
    return json.loads(call(TRE / "audit-decide.sql", "ws applied", ws, [{"id": i, "decision": d, "by": b} for i, d, b in items])[0]["applied"])


def rid(key, ws=WS) -> str:
    return sql(f"SELECT id FROM audit_recommendations WHERE workspace_id = '{ws}' AND fingerprint = '{key}'")


def queue(ws=WS) -> dict:
    row = call(TRE / "audit-queue.sql", "ws has_sheet recommendations agents", ws)[0]
    return {"sheet": row["has_sheet"] == "t", "recs": json.loads(row["recommendations"]), "agents": json.loads(row["agents"])}


def back(days, ws=WS) -> None:
    """Passa o tempo: tudo o que está gravado fica `days` dias mais velho."""
    d = f"- interval '{days} days'"
    sql(f"UPDATE agent_snapshots SET checked_at = checked_at {d}, changed_at = changed_at {d} WHERE workspace_id = '{ws}';"
        f"UPDATE audit_recommendations SET decided_at = decided_at {d}, closed_at = closed_at {d}, first_seen_at = first_seen_at {d} WHERE workspace_id = '{ws}';"
        f"UPDATE analysis_jobs SET covered_until = covered_until {d}, finished_at = finished_at {d} WHERE workspace_id = '{ws}';")


class AuditorTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE audit_recommendations, agent_snapshots, analyst_runs, analysis_jobs, agents, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}'); INSERT INTO agents (workspace_id, agent_id, name, role, api_status) VALUES ('{w}', 'AG', 'Suporte', 'analyzed', 'ACTIVE'), ('{w}', 'AN', 'Analista', 'analyst', 'ACTIVE');"
                      f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, {lit(CONFIG)}, 'teste');" for w in (WS, OTHER)))

    def test_due_once_a_week(self):
        self.assertEqual(due(), [f"{WS}:AG", f"{OTHER}:AG"], "o analista fica de fora")
        self.assertEqual(due(WS), [f"{WS}:AG"])
        check()
        self.assertEqual(due(), [f"{OTHER}:AG"], "já verificado nesta semana")
        monday = "date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'"
        sql(f"UPDATE agent_snapshots SET checked_at = {monday}")
        self.assertEqual(due(WS), [])
        sql(f"UPDATE agent_snapshots SET checked_at = {monday} - interval '1 second'")
        self.assertEqual(due(WS), [f"{WS}:AG"], "domingo à noite já é a semana passada")
        check()
        self.assertEqual(due(WS), [], "verificado de novo")
        sql(f"UPDATE agent_snapshots SET checked_at = {monday} - interval '1 second'")
        self.assertEqual(due("", "1"), [f"{OTHER}:AG"], "quem nunca foi verificado vai primeiro")
        sql(f"INSERT INTO agents (workspace_id, agent_id, name, role, api_status) VALUES ('{WS}', 'AI', 'Parado', 'analyzed', 'INACTIVE'), ('{WS}', 'IG', 'Ignorado', 'ignored', 'ACTIVE'), ('{WS}', 'LB', 'Lab', 'lab', 'ACTIVE')")
        self.assertEqual(due(WS), [f"{WS}:AI", f"{WS}:AG"], "todos os agentes do workspace, também os inativos")
        for change in ("UPDATE tenants SET status = 'paused'", "UPDATE tenant_configs SET config = jsonb_set(config, '{analysis,tasks,agent_audit,enabled}', 'false')", "UPDATE tenant_configs SET config = config #- '{analysis,tasks,agent_audit}'"):
            sql(change + f" WHERE workspace_id = '{WS}'")
            self.assertEqual(due(WS), [], change)
            sql(f"UPDATE tenants SET status = 'active'; UPDATE tenant_configs SET config = {lit(CONFIG)}")

    def test_the_list_is_what_the_last_check_found(self):
        self.assertEqual(check(finding(), finding("rule:b")), {"checked": 1, "consumed": 0, "opened": 2, "reopened": 0, "gone": 0})
        self.assertEqual(check(finding(), finding("rule:b")), {"checked": 1, "consumed": 0, "opened": 0, "reopened": 0, "gone": 0}, "repetir não muda nada")
        self.assertEqual(check(finding(finding="Texto novo"), finding("rule:c"), finding("rule:c"))["opened"], 1)
        self.assertEqual(recs(), "rule:a:open rule:b:gone rule:c:open")
        self.assertEqual(sql("SELECT finding FROM audit_recommendations WHERE fingerprint = 'rule:a'"), "Texto novo")
        self.assertEqual(check(finding("rule:b"))["reopened"], 1)
        self.assertEqual(recs(), "rule:a:gone rule:b:open+ rule:c:gone")
        self.assertEqual(sql("SELECT count(*) FROM audit_recommendations WHERE status = 'open' AND closed_at IS NOT NULL"), "0")
        self.assertEqual(recs(OTHER), "", "nada do outro cliente")

    def test_after_a_decision(self):
        check(finding(), finding("rule:b"), finding("rule:c"))
        self.assertEqual(decide((rid("rule:a"), "applied", "Ana"), (rid("rule:b"), "dismissed", "Ana"), (rid("rule:c"), "applied", " ")), [rid("rule:a"), rid("rule:b")])
        self.assertEqual(decide((rid("rule:a"), "applied", "Bia"), ("999999", "applied", "Ana")), [], "repetida ou inexistente")
        self.assertEqual(decide((rid("rule:a"), "gone", "Ana")), [], "status que uma pessoa não pode dar")
        self.assertEqual(decide((rid("rule:c"), "applied", "Ana"), ws=OTHER), [], "de outro cliente")
        self.assertEqual(check(finding(), finding("rule:b"), finding("rule:c"), read=now(-1))["reopened"], 0, "a leitura é de antes da marcação")
        self.assertEqual(check(finding(), finding("rule:b"), finding("rule:c"), read=now(1))["reopened"], 1)
        self.assertEqual(recs(), "rule:a:open+ rule:b:dismissed rule:c:open")
        self.assertEqual(check(finding(), read=now(1)), {"checked": 1, "consumed": 0, "opened": 0, "reopened": 0, "gone": 1})
        self.assertEqual(recs(), "rule:a:open+ rule:b:dismissed rule:c:gone", "a descartada continua descartada mesmo se sumir")
        self.assertEqual(decide((rid("rule:c"), "applied", "Ana")), [], "a que sumiu não recebe status")
        self.assertEqual(decide((rid("rule:b"), "open", "Ana"), (rid("rule:a"), "applied", "Ana")), [rid("rule:a"), rid("rule:b")])
        self.assertEqual(recs(), "rule:a:applied rule:b:open rule:c:gone")

    def test_ai_only_when_the_text_changes(self):
        self.assertEqual(schedule(), 0, "sem verificação não há o que analisar")
        check()
        self.assertEqual([schedule(), schedule()], [1, 0])
        answered()
        check()
        self.assertEqual(schedule(), 0, "texto igual não gasta crédito")
        back(8)
        check()
        self.assertEqual(schedule(), 0)
        check(items=[*ITEMS, {"id": "x", "type": "TREINAMENTO", "label": "x", "text": "novo"}])
        self.assertEqual(schedule(), 1)
        check(items=ITEMS[:1])
        self.assertEqual(schedule(), 0, "o job pendente cobre a mudança nova")
        sql(f"""DELETE FROM analysis_jobs; UPDATE tenant_configs SET config = jsonb_set(config, '{{analysis,tasks,agent_audit,trigger}}', '"conversation_idle"')""")
        self.assertEqual(schedule(), 0, "só a tarefa com o gatilho agent_changed lê agentes")
        sql(f"UPDATE tenant_configs SET config = {lit(CONFIG)}")
        schedule()
        self.assertEqual(sql(f"SELECT count(*) FROM analysis_jobs j JOIN agent_snapshots s ON s.agent_id = j.subject_id AND s.workspace_id = j.workspace_id WHERE j.status = 'pending' AND j.covered_until = s.changed_at AND s.workspace_id = '{WS}'"), "1")

    def test_failed_analysis_waits_for_the_next_check(self):
        check()
        schedule()
        sql("UPDATE analysis_jobs SET status = 'failed', finished_at = now() + interval '1 second'")
        self.assertEqual(schedule(), 0)
        back(8)
        check()
        self.assertEqual(schedule(), 1, "a verificação seguinte tenta de novo")

    def test_who_is_not_analyzed(self):
        check()
        check(ws=OTHER, items=[])
        sql(f"UPDATE agents SET role = 'ignored' WHERE workspace_id = '{WS}'")
        self.assertEqual(schedule(), 0, "agente ignorado e agente sem texto")
        self.assertEqual(queue()["agents"], [])

    def test_the_analyst_reads_the_texts(self):
        check(ws=OTHER, items=[{"id": "behavior", "type": "COMPORTAMENTO", "label": "x", "text": "de outro cliente"}])
        check()
        schedule()
        job = sql(f"SELECT jsonb_build_array(jsonb_build_object('job_id', id, 'workspace_id', workspace_id, 'job_type', job_type, 'subject_type', subject_type, 'subject_id', subject_id)) FROM analysis_jobs WHERE workspace_id = '{WS}'")
        row = call(CORE / "analysis-subjects.sql", "job_id ws agent model version enabled allowed messages rules record", job, "1")[0]
        self.assertEqual([row["version"], row["enabled"], row["allowed"]], ["v1", "t", "t"])
        self.assertEqual(json.loads(row["messages"]), [{"id": i["id"], "role": "user", "type": i["type"], "text": i["text"], "sent_at": None} for i in ITEMS], "todos os textos, na ordem, mesmo com o limite de mensagens em 1")

    def test_ai_recommendations(self):
        check(finding())
        schedule()
        job = answered({"findings": [{"kind": "gap"}]})
        row = jobs()[0]
        self.assertEqual([int(row["job_id"]), row["agent"], row["fresh"], json.loads(row["output"]), json.loads(row["known"]), json.loads(row["rules"])], [job, "AG", "t", {"findings": [{"kind": "gap"}]}, [], ["rule:a"]])
        self.assertEqual(jobs(OTHER), [])
        self.assertEqual(ai(finding("ai:x", kind="gap"), finding("ai:y", kind="gap")), {"checked": 0, "consumed": 1, "opened": 2, "reopened": 0, "gone": 0})
        self.assertEqual(ai(finding("ai:z"), job=row), {"checked": 0, "consumed": 0, "opened": 0, "reopened": 0, "gone": 0}, "o mesmo job não vale duas vezes")
        self.assertEqual(jobs(), [])
        self.assertEqual(recs(), "ai:x:open ai:y:open rule:a:open", "a análise não mexe nas regras fixas")
        check()
        self.assertEqual(recs(), "ai:x:open ai:y:open rule:a:gone", "a regra não mexe nas da IA")
        self.assertEqual(sql("SELECT count(*) FROM audit_recommendations WHERE source = 'ai' AND analyst_run_id IS NOT NULL"), "2")
        decide((rid("ai:x"), "dismissed", "Ana"))
        check(items=ITEMS[:1])
        schedule()
        answered()
        self.assertEqual(json.loads(jobs()[0]["rules"]), [], "a regra que sumiu não conta")
        self.assertEqual({p["fingerprint"] for p in json.loads(jobs()[0]["known"])}, {"ai:x", "ai:y"}, "a descartada também é conhecida")
        self.assertEqual(ai(finding("ai:x", kind="gap"))["gone"], 1)
        self.assertEqual(recs(), "ai:x:dismissed ai:y:gone rule:a:gone")

    def test_old_analysis_is_only_consumed(self):
        check()
        schedule()
        answered()
        check(items=ITEMS[:1])
        self.assertEqual(jobs()[0]["fresh"], "f")
        self.assertEqual(ai(finding("ai:x")), {"checked": 0, "consumed": 1, "opened": 0, "reopened": 0, "gone": 0})
        self.assertEqual([recs(), schedule()], ["", 1])

    def test_applied_without_any_change(self):
        def scene(unread=0, items=ITEMS):
            self.setUp()
            check()
            schedule()
            answered()
            ai(finding("ai:x", kind="gap"))
            back(3)
            decide((rid("ai:x"), "applied", "Ana"))
            back(5)
            return check(items=items, unread=unread)["reopened"], recs()
        self.assertEqual(scene(), (1, "ai:x:open+"), "marcou como aplicada, mas o texto é o mesmo")
        self.assertEqual(scene(unread=1), (0, "ai:x:applied"), "a correção pode estar no site, que não lemos")
        self.assertEqual(scene(items=ITEMS[:1]), (0, "ai:x:applied"), "mudou: quem diz é a análise nova")
        back(8)
        self.assertEqual([check(items=ITEMS[:1])["reopened"], recs()], [0, "ai:x:applied"], "a análise do texto novo ainda não saiu")

    def test_removed_agent(self):
        check(finding())
        schedule()
        answered()
        ai(finding("ai:x"))
        self.assertEqual(check(items=[], removed=True)["gone"], 2)
        self.assertEqual([recs(), schedule(), due(WS)], ["ai:x:gone rule:a:gone", 0, []])
        self.assertTrue(queue()["agents"][0]["removed"])
        self.assertEqual(check(finding())["reopened"], 1)
        self.assertFalse(queue()["agents"][0]["removed"])

    def test_queue(self):
        self.assertEqual(queue(), {"sheet": True, "recs": [], "agents": []})
        check(finding(priority="low"), finding("rule:b"), finding("rule:c"), finding("rule:d"))
        q = queue()
        self.assertEqual([(r["finding"], r["priority"], r["agent_name"], r["status"]) for r in q["recs"]][3], ("Achado", "low", "Suporte", "open"))
        self.assertEqual([(a["agent_id"], a["open"], a["high"], a["ai"], a["active"]) for a in q["agents"]], [("AG", 4, 3, None, True)])
        schedule()
        self.assertEqual(queue()["agents"][0]["ai"], "pending")
        answered()
        self.assertEqual(queue()["agents"][0]["ai"], "done")
        decide((rid("rule:b"), "dismissed", "Ana"), (rid("rule:c"), "applied", "Ana"))
        check(finding(priority="low"), finding("rule:b"), finding("rule:c"), read=now(-1))
        self.assertEqual(len(queue()["recs"]), 4, "decididas e sumidas há pouco continuam na aba")
        self.assertEqual(queue()["agents"][0]["open"], 1)
        check(finding(priority="low"), items=ITEMS[:1])
        self.assertIsNone(queue()["agents"][0]["ai"], "a análise feita é do texto antigo")
        back(31)
        self.assertEqual([r["priority"] for r in queue()["recs"]], ["low"], "depois de 30 dias, só as abertas")
        self.assertEqual(queue(OTHER)["recs"], [])

    def test_concurrent(self):
        payload = {"agent_id": "AG", "source": "rule", "read_at": now(), "snapshot": {"items": ITEMS, "coverage": {}, "removed": False}, "findings": [finding(), finding("rule:b")]}
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            opened = [r["opened"] for r in pool.map(lambda _: apply(payload), range(4))]
        self.assertEqual([sum(opened), recs()], [2, "rule:a:open rule:b:open"])
        # Sobreposição garantida: a segunda começa enquanto a primeira ainda não terminou a transação.
        payload["findings"].append(finding("rule:c"))
        run = statement(TRE / "audit-apply.sql", WS, payload)
        with concurrent.futures.ThreadPoolExecutor(1) as pool:
            first = pool.submit(sql, f"BEGIN;\n{run}\nSELECT pg_sleep(3);\nCOMMIT;")
            for _ in range(50):
                if sql("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND query LIKE '%pg_sleep(3)%' AND wait_event = 'PgSleep'") == "1":
                    break
            self.assertEqual(apply(payload)["opened"], 0)
            first.result()
        self.assertEqual(recs(), "rule:a:open rule:b:open rule:c:open")

    def test_constraints(self):
        check(finding())
        base = f"INSERT INTO audit_recommendations (workspace_id, agent_id, source, fingerprint, kind, priority, finding, recommendation"
        for bad in (f"{base}) VALUES ('{WS}', 'NADA', 'rule', 'x', 'gap', 'low', 'a', 'b')", f"{base}) VALUES ('{WS}', 'AG', 'ai', 'x', 'gap', 'low', 'a', 'b')", f"{base}, status) VALUES ('{WS}', 'AG', 'rule', 'x', 'gap', 'low', 'a', 'b', 'applied')",
                    f"{base}) VALUES ('{WS}', 'AG', 'rule', 'rule:a', 'gap', 'low', 'a', 'b')", "UPDATE audit_recommendations SET status = 'gone'", "UPDATE agent_snapshots SET items = '{}'",
                    f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, due_at) VALUES ('{WS}', 'x', 'outro', 'AG', now())"):
            with self.assertRaises(PgError, msg=bad):
                sql(bad)

    def test_volume(self):
        """300 agentes com 100 textos e 20 recomendações cada: a tela e a fila continuam rápidas."""
        sql(f"INSERT INTO agents (workspace_id, agent_id, name, role) SELECT '{WS}', 'V' || i, 'Agente ' || i, 'analyzed' FROM generate_series(1, 300) i;"
            f"INSERT INTO agent_snapshots (workspace_id, agent_id, items, content_hash) SELECT '{WS}', 'V' || i, (SELECT jsonb_agg(jsonb_build_object('id', 'training:' || k, 'type', 'TREINAMENTO', 'label', 'x', 'text', repeat('palavra ', 150))) FROM generate_series(1, 100) k), 'h' FROM generate_series(1, 300) i;"
            f"INSERT INTO audit_recommendations (workspace_id, agent_id, source, fingerprint, kind, priority, finding, recommendation) SELECT '{WS}', 'V' || i, 'rule', 'rule:' || k, 'config', 'low', 'a', 'b' FROM generate_series(1, 300) i, generate_series(1, 20) k;")
        for path, params in ((TRE / "audit-queue.sql", [""]), (CORE / "analysis-schedule.sql", []), (TRE / "audit-due.sql", ["", "30"])):
            out = sql(statement(path, *params).replace("\nEXECUTE s", "\nEXPLAIN (ANALYZE, TIMING OFF) EXECUTE s"))
            ms = float(next(line for line in out.splitlines() if "Execution Time" in line).split(":")[1].split()[0])
            self.assertLess(ms, 3000, path.name)
        self.assertEqual(len(queue()["recs"]), 500)

    def test_z_down_and_up(self):
        check(finding())
        schedule()
        answered()
        migrate = [sys.executable, "-I", str(REPO / "db" / "migrate.py")]
        steps = len([p for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql") and p.name >= "0018"])
        subprocess.run([*migrate, "down", "--steps", str(steps), "--db", TEST_DB], check=True, capture_output=True)
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs WHERE subject_type = 'agent'"), "0")
        self.assertEqual(sql("SELECT to_regclass('agent_snapshots') IS NULL AND to_regclass('audit_recommendations') IS NULL"), "t")
        subprocess.run([*migrate, "up", "--db", TEST_DB], check=True, capture_output=True)
        self.assertEqual(check(finding())["opened"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
