"""Testes da migração 0004_analysis e das consultas SQL da fila de análises (D-037, D-040).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_analysis.
As consultas são as mesmas embutidas no GPTM | CORE | ANALISTA | EXECUTOR, executadas com PREPARE/EXECUTE.
Dados fictícios. Uso: python -I tests/db/test_analysis.py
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

TEST_DB = "gptm_intel_test_analysis"
WS, OTHER_WS, ANALYSIS_WS = "WSANALISETESTE", "WSANALISEOUTRO", "WSANALISTA"
AG, ANALYST = "AGATENDETESTE", "AGANALISTATESTE"
SQL_DIR = REPO / "workflows" / "core" / "sql"
MAX_ATTEMPTS = "5"
CAP = "100"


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


def config(tasks: dict, **extra) -> str:
    analysis = {"workspace_id": ANALYSIS_WS, "agent_id": ANALYST, "model": "GPT_6_LUNA", "idle_minutes": 15,
                "excluded_chat_types": ["API"], "excluded_context_prefixes": ["gptm-analyst-", "gptm-lab-"], "tasks": tasks}
    analysis.update(extra)
    return json.dumps({"analysis": analysis, "shadow_mode": True, "alerts": {}, "sheets": {}, "crm": {}, "rules": {}})


CONV = {"conversa": {"trigger": "conversation_idle", "prompt_version": "v1"}}
FIN = {"fim": {"trigger": "interaction_finished", "prompt_version": "v1"}}


class AnalysisTest(unittest.TestCase):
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
        sql("TRUNCATE analyst_runs, analysis_jobs, messages, chats, interactions, agents, tenant_configs, tenants CASCADE;")
        sql(f"""INSERT INTO tenants (workspace_id, name) VALUES ('{WS}', 'Cliente ficticio'), ('{OTHER_WS}', 'Outro'), ('{ANALYSIS_WS}', 'Analise');
                INSERT INTO agents (workspace_id, agent_id, name, role) VALUES
                  ('{WS}', '{AG}', 'Atende', 'analyzed'), ('{WS}', 'AGLAB', 'Lab', 'lab'), ('{OTHER_WS}', 'AGOUTRO', 'Outro', 'analyzed'),
                  ('{ANALYSIS_WS}', '{ANALYST}', 'Analista', 'analyst');
                INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES
                  ('{WS}', 1, true, {lit(config(dict(CONV, **FIN)))}, 'teste');""")

    def chat(self, chat_id: str, *, agent: str = AG, ws: str = WS, chat_type: str = "Z_API", context: str | None = None,
             synthetic: bool = False):
        sql(f"""INSERT INTO chats (workspace_id, chat_id, context_id, agent_id, chat_type, is_synthetic)
                VALUES ('{ws}', '{chat_id}', {lit(context)}, '{agent}', '{chat_type}', {str(synthetic).lower()})""")

    def msg(self, chat_id: str, message_id: str, minutes_ago: float, role: str = "user", ws: str = WS, text: str = "Oi"):
        sql(f"""INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source)
                VALUES ('{ws}', '{message_id}', '{chat_id}', '{role}', 'TEXT', {lit(text)},
                        now() - make_interval(secs => {minutes_ago * 60}), 'api')""")

    def jobs(self, where: str = "true") -> list[list[str]]:
        out = sql(f"SELECT job_type, subject_id, status, round(extract(epoch FROM due_at - now()) / 60)::int, attempts "
                  f"FROM analysis_jobs WHERE {where} ORDER BY id")
        return [line.split("|") for line in out.splitlines() if line]

    def claim(self, limit: int = 10) -> list[list[str]]:
        return call("analysis-claim.sql", str(limit), MAX_ATTEMPTS, CAP)

    def test_01_migration_down_and_up(self):
        ups = [p.name for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql")]
        later = len([n for n in ups if n >= "0004"])
        self.assertEqual(run("db/migrate.py", "down", "--steps", str(later)).returncode, 0)
        self.assertEqual(sql("SELECT to_regclass('analysis_jobs') IS NULL AND to_regclass('analyst_runs') IS NULL"), "t")
        self.assertEqual(run("db/migrate.py", "up").returncode, 0)
        self.assertEqual(sql("SELECT count(*) FROM schema_migrations"), str(len(ups)))
        # Índices começam por workspace_id (regra de dados).
        out = sql("SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('analysis_jobs', 'analyst_runs') AND indexname NOT LIKE '%pkey' AND indexname NOT LIKE '%\\_retention'")  # retenção: exceção da D-059
        for line in out.splitlines():
            self.assertIn("(workspace_id", line.split("|")[1], line)

    def test_02_idle_wait_and_reschedule(self):
        self.chat("C1")
        self.msg("C1", "M1", 5)
        self.msg("C1", "M0", 6, role="assistant")
        self.assertEqual(call("analysis-schedule.sql")[0], ["1", "0", "0", "0", "0"])
        self.assertEqual(self.jobs(), [["conversa", "C1", "pending", "10", "0"]])  # 5 min atrás + 15 de espera
        self.assertEqual(self.claim(), [], "dentro da espera não é reivindicado")
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"], "sem mensagem nova: nada muda")
        self.msg("C1", "M2", 1)
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "1", "0", "0", "0"])
        self.assertEqual(self.jobs(), [["conversa", "C1", "pending", "14", "0"]])
        self.msg("C1", "M3", 0.5, role="assistant")
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"], "resposta do agente não reprograma")
        # Vencido (mensagem há 20 min): reivindicado.
        self.chat("C2")
        self.msg("C2", "M4", 20)
        call("analysis-schedule.sql")
        claimed = self.claim()
        self.assertEqual([r[1:5] for r in claimed], [[WS, "conversa", "chat", "C2"]])

    def test_03_excluded_traffic_and_config(self):
        self.chat("SINT", synthetic=True)
        self.chat("API1", chat_type="API")
        self.chat("CTXLAB", context="gptm-lab-0001")
        self.chat("LAB", agent="AGLAB")
        self.chat("NOAGENT", agent="AGDESCONHECIDO")
        self.chat("OLD")
        self.chat("OUT", agent="AGOUTRO", ws=OTHER_WS)
        for i, c in enumerate(["SINT", "API1", "CTXLAB", "LAB", "NOAGENT"]):
            self.msg(c, f"X{i}", 20)
        self.msg("OLD", "OLD1", 60 * 72)  # além de max_message_age_hours (48)
        self.msg("OUT", "O1", 20, ws=OTHER_WS)  # cliente sem tarefas configuradas
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"])
        # Tarefa desligada e nome inválido não agendam; cliente pausado também não.
        self.chat("C1")
        self.msg("C1", "M1", 20)
        sql(f"""UPDATE tenant_configs SET config = {lit(config({'conversa': dict(CONV['conversa'], enabled=False), 'Ruim;--': CONV['conversa']}))}""")
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"])
        sql(f"UPDATE tenant_configs SET config = {lit(config(CONV))}; UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"])
        sql(f"UPDATE tenants SET status = 'active' WHERE workspace_id = '{WS}'")
        self.assertEqual(call("analysis-schedule.sql")[0], ["1", "0", "0", "0", "0"])
        # idle_minutes por cliente.
        sql(f"UPDATE tenant_configs SET config = {lit(config(CONV, idle_minutes=60))}")
        self.chat("C3")
        self.msg("C3", "M3", 1)
        call("analysis-schedule.sql")
        self.assertEqual(self.jobs("subject_id = 'C3'")[0][3], "59")

    def test_04_finished_interaction_runs_now_once(self):
        self.chat("C1")
        sql(f"""INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at, resolved_at, channel_type) VALUES
                ('{WS}', 'I1', 'C1', '{AG}', 'RESOLVED', now() - interval '30 minutes', now() - interval '2 minutes', 'Z_API'),
                ('{WS}', 'I2', 'C1', '{AG}', 'RUNNING', now() - interval '30 minutes', NULL, 'Z_API'),
                ('{WS}', 'I3', 'C1', '{AG}', 'RESOLVED', now() - interval '30 minutes', now() - interval '2 minutes', 'API')""")
        # A resposta de uma pessoa da empresa só chega pela sincronização: antes de a conversa ser lida até o fim, nada é agendado.
        for synced, messages in (("1 minute", "3 minutes"), ("3 minutes", "1 minute")):
            sql(f"UPDATE chats SET synced_at = now() - interval '{synced}', messages_synced_at = now() - interval '{messages}', last_message_at = now() - interval '2 minutes'")
            self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"], (synced, messages))
        sql("UPDATE chats SET synced_at = now(), last_message_at = now() - interval '2 minutes' - interval '1 second'; UPDATE chats SET messages_synced_at = last_message_at")
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "1", "0", "0"])
        self.assertEqual(self.jobs(), [["fim", "I1", "pending", "0", "0"]])
        job = self.claim()[0]
        call("analysis-finish.sql", [], [{"job_id": int(job[0]), "outcome": "done"}], MAX_ATTEMPTS)
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"], "atendimento analisado não volta")

    def test_05_two_executors_never_share_a_job(self):
        for i in range(6):
            self.chat(f"C{i}")
            self.msg(f"C{i}", f"M{i}", 20)
        call("analysis-schedule.sql")
        results: dict[int, str] = {}

        def worker(n: int):
            results[n] = psql(f"BEGIN;\n{prepared('analysis-claim.sql', '4', MAX_ATTEMPTS, CAP)}\nSELECT pg_sleep(2);\nCOMMIT;", db=TEST_DB)

        threads = [threading.Thread(target=worker, args=(n,)) for n in range(2)]
        threads[0].start()
        time.sleep(0.7)
        threads[1].start()
        for t in threads:
            t.join()
        ids = [[line.split("|")[0] for line in results[n].splitlines() if "|" in line] for n in range(2)]
        self.assertEqual(len(ids[0]), 4)
        self.assertEqual(len(ids[1]), 0, "reivindicação simultânea espera a próxima rodada (trava consultiva)")
        rest = [r[0] for r in self.claim()]
        self.assertEqual(len(rest), 2)
        self.assertEqual(set(ids[0]) & set(rest), set())
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs WHERE status = 'running' AND attempts = 1"), "6")

    def test_05b_global_cap_inactive_tenant_and_subject_type(self):
        for i in range(5):
            self.chat(f"C{i}")
            self.msg(f"C{i}", f"M{i}", 20)
        call("analysis-schedule.sql")
        self.assertEqual(len(call("analysis-claim.sql", "10", MAX_ATTEMPTS, "2")), 2, "teto de 2 simultâneas")
        self.assertEqual(call("analysis-claim.sql", "10", MAX_ATTEMPTS, "2"), [], "teto cheio: nada")
        self.assertEqual(len(call("analysis-claim.sql", "10", MAX_ATTEMPTS, "3")), 1)
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertEqual(self.claim(), [], "cliente pausado: jobs pendentes não são reivindicados")
        sql(f"UPDATE tenants SET status = 'active' WHERE workspace_id = '{WS}'")
        # Mesmo ID como chat e como atendimento na mesma tarefa: jobs separados.
        sql(f"""INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, due_at) VALUES
                ('{WS}', 'conversa', 'chat', 'X1', now() + interval '1 hour'), ('{WS}', 'conversa', 'interaction', 'X1', now() + interval '1 hour')""")
        self.assertEqual(sql(f"SELECT count(*) FROM analysis_jobs WHERE subject_id = 'X1' AND status = 'pending'"), "2")

    def test_06_finish_outcomes(self):
        for c in ["C1", "C2", "C3", "C4"]:
            self.chat(c)
            self.msg(c, f"M{c}", 20)
        call("analysis-schedule.sql")
        jobs = {r[4]: int(r[0]) for r in self.claim()}
        run_ok = {"workspace_id": WS, "job_id": jobs["C1"], "task": "conversa", "prompt_version": "v1", "model": "GPT_6_LUNA",
                  "analysis_workspace_id": ANALYSIS_WS, "analyst_agent_id": ANALYST, "context_id": "gptm-analyst-00000000000000000001",
                  "attempt": 1, "latency_ms": 4000, "success": True, "valid": True, "output": {"confidence": 0.9, "evidence": []},
                  "dropped_items": 0, "error": None}
        run_bad = dict(run_ok, job_id=jobs["C2"], context_id="gptm-analyst-00000000000000000002", success=False, valid=False,
                       output=None, error="permanent http_error: HTTP 404")
        outcomes = [{"job_id": jobs["C1"], "outcome": "done", "valid_context_id": run_ok["context_id"]},
                    {"job_id": jobs["C2"], "outcome": "failed", "error": "permanent http_error"},
                    {"job_id": jobs["C3"], "outcome": "retry", "error": "transient"},
                    {"job_id": jobs["C4"], "outcome": "skipped", "error": "sem mensagem"}]
        row = call("analysis-finish.sql", [run_ok, run_bad], outcomes, MAX_ATTEMPTS)[0]
        self.assertEqual(row[:5] + row[6:], ["2", "1", "1", "1", "1", "1"])
        self.assertEqual([(f["job_id"], f["workspace_id"], f["task"]) for f in json.loads(row[5])], [(jobs["C2"], WS, "conversa")])
        self.assertEqual(sql(f"SELECT status, result_run_id IS NOT NULL, finished_at IS NOT NULL FROM analysis_jobs WHERE id = {jobs['C1']}"), "done|t|t")
        self.assertEqual(sql(f"SELECT output->>'confidence' FROM analyst_runs r JOIN analysis_jobs j ON j.result_run_id = r.id WHERE j.id = {jobs['C1']}"), "0.9")
        # retry: o job fecha (skipped) e um novo entra na fila com espera (1ª tentativa: 5 min), herdando as tentativas.
        self.assertEqual(sql(f"SELECT status, last_error FROM analysis_jobs WHERE id = {jobs['C3']}"), "skipped|retry: transient")
        self.assertEqual(self.jobs("subject_id = 'C3' AND status = 'pending'"), [["conversa", "C3", "pending", "5", "1"]])
        # Repetir a gravação (execução reprocessada) não duplica chamadas nem reabre jobs.
        self.assertEqual(call("analysis-finish.sql", [run_ok, run_bad], outcomes, MAX_ATTEMPTS)[0], ["0", "0", "0", "0", "0", "[]", "0"])
        self.assertEqual(sql("SELECT count(*) FROM analyst_runs"), "2")
        # Jobs fechados não são reagendados pela mesma mensagem; mensagem nova cria outro job.
        self.assertEqual(call("analysis-schedule.sql")[0], ["0", "0", "0", "0", "0"])
        self.msg("C1", "MC1b", 1)
        self.assertEqual(call("analysis-schedule.sql")[0], ["1", "0", "0", "0", "0"])

    def test_07_retry_limits_stuck_jobs_and_newer_message(self):
        self.chat("C1")
        self.msg("C1", "M1", 20)
        call("analysis-schedule.sql")
        job = int(self.claim()[0][0])
        # Mensagem nova enquanto roda: novo job pendente; a falha transitória do antigo vira skipped.
        self.msg("C1", "M2", 1)
        self.assertEqual(call("analysis-schedule.sql")[0], ["1", "0", "0", "0", "0"])
        row = call("analysis-finish.sql", [], [{"job_id": job, "outcome": "retry", "error": "transient"}], MAX_ATTEMPTS)[0]
        self.assertEqual(sql(f"SELECT status FROM analysis_jobs WHERE id = {job}"), "skipped")
        self.assertEqual(row[6], "0", "o pendente mais novo cobre a conversa: nenhum job extra")
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs WHERE subject_id = 'C1' AND status = 'pending'"), "1")
        # Job preso (execução morreu): volta após o travamento; no limite de tentativas vira failed.
        sql("UPDATE analysis_jobs SET due_at = now() - interval '1 minute' WHERE status = 'pending'")
        stuck = int(self.claim()[0][0])
        sql(f"UPDATE analysis_jobs SET locked_until = now() - interval '1 second' WHERE id = {stuck}")
        self.assertEqual(self.claim()[0][0], str(stuck))
        self.assertEqual(sql(f"SELECT attempts FROM analysis_jobs WHERE id = {stuck}"), "2")
        sql(f"UPDATE analysis_jobs SET locked_until = now() - interval '1 second', attempts = {MAX_ATTEMPTS} WHERE id = {stuck}")
        self.assertEqual(self.claim(), [])
        row = call("analysis-expire.sql", MAX_ATTEMPTS)[0]
        self.assertEqual(row[0], "1")
        self.assertEqual([f["job_id"] for f in json.loads(row[1])], [stuck], "preso encerrado vai para o registro de falhas")
        self.assertEqual(sql(f"SELECT status, left(last_error, 12) FROM analysis_jobs WHERE id = {stuck}"), "failed|max_attempts")
        self.assertEqual(call("analysis-expire.sql", MAX_ATTEMPTS)[0][0], "0")
        # retry no limite de tentativas: failed.
        self.chat("C9")
        self.msg("C9", "M9", 20)
        call("analysis-schedule.sql")
        j9 = int(self.claim()[0][0])
        sql(f"UPDATE analysis_jobs SET attempts = {MAX_ATTEMPTS} WHERE id = {j9}")
        call("analysis-finish.sql", [], [{"job_id": j9, "outcome": "retry", "error": "transient"}], MAX_ATTEMPTS)
        self.assertEqual(sql(f"SELECT status FROM analysis_jobs WHERE id = {j9}"), "failed")
        # Só jobs em execução são fechados (um job já fechado não é alterado por outra execução).
        call("analysis-finish.sql", [], [{"job_id": j9, "outcome": "done"}], MAX_ATTEMPTS)
        self.assertEqual(sql(f"SELECT status FROM analysis_jobs WHERE id = {j9}"), "failed")

    def test_08_subjects_transcript_and_isolation(self):
        self.chat("C1")
        for i in range(5):
            self.msg("C1", f"M{i}", 30 - i, role="user" if i % 2 == 0 else "assistant", text=f"texto {i}")
        self.chat("C1", ws=OTHER_WS, agent="AGOUTRO")
        self.msg("C1", "OUTRO1", 25, ws=OTHER_WS, text="de outro cliente")
        sql(f"""INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at, resolved_at)
                VALUES ('{WS}', 'I1', 'C1', '{AG}', 'RESOLVED', now() - interval '27.8 minutes', now() - interval '27.5 minutes')""")  # janela ±1 min: M2 e M3
        jobs = [{"job_id": 1, "workspace_id": WS, "job_type": "conversa", "subject_type": "chat", "subject_id": "C1"},
                {"job_id": 2, "workspace_id": WS, "job_type": "fim", "subject_type": "interaction", "subject_id": "I1"},
                {"job_id": 3, "workspace_id": OTHER_WS, "job_type": "conversa", "subject_type": "chat", "subject_id": "C1"}]
        rows = {int(r[0]): r for r in call("analysis-subjects.sql", jobs, "3")}
        self.assertEqual(rows[1][1:7], [ANALYSIS_WS, ANALYST, "GPT_6_LUNA", "v1", "t", "f"], "workspace de análise sem analysis_host: não permitido")
        msgs = json.loads(rows[1][7])
        self.assertEqual([m["id"] for m in msgs], ["M2", "M3", "M4"], "as 3 mais recentes, em ordem")
        self.assertEqual([m["id"] for m in json.loads(rows[2][7])], ["M2", "M3"], "só a janela do atendimento")
        self.assertEqual(rows[3][1:7], ["", "", "", "", "f", "f"], "cliente sem configuração ativa")
        self.assertEqual([m["id"] for m in json.loads(rows[3][7])], ["OUTRO1"], "nunca mistura clientes")
        sql(f"UPDATE tenants SET analysis_host = true WHERE workspace_id = '{ANALYSIS_WS}'")
        self.assertEqual(call("analysis-subjects.sql", jobs[:1], "3")[0][6], "t")
        sql(f"UPDATE tenant_configs SET config = jsonb_set(config, '{{analysis,tasks,conversa,enabled}}', 'false')")
        self.assertEqual(call("analysis-subjects.sql", jobs[:1], "3")[0][5], "f", "tarefa desligada depois de agendada")


if __name__ == "__main__":
    unittest.main(verbosity=2)
