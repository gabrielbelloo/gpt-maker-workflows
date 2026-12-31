"""Testes dos casos não resolvidos (migração 0014, unresolved-*.sql, analysis-schedule.sql, analysis-subjects.sql) com a lógica real
de src/unresolved.js (D-076).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_unresolved_<pid>. Dados fictícios.
As consultas e o código são os mesmos embutidos em GPTM | ATENDENTE | NAO RESOLVIDOS | ANALISE e | RESUMO.
Uso: python -I tests/db/test_unresolved.py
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

TEST_DB = f"gptm_intel_test_unresolved_{os.getpid()}"  # permite rodar em partes ao mesmo tempo
WS, OTHER = "WSNAO1", "WSNAO2"
CORE, ATE = REPO / "workflows" / "core" / "sql", REPO / "workflows" / "atendente" / "sql"
JS = ("const U=require('./workflows/atendente/src/unresolved.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>"
      "console.log(JSON.stringify(JSON.parse(t).map(U.unresolvedCase))))")
CONFIG = json.dumps({"shadow_mode": True, "analysis": {"tasks": {"unresolved": {"trigger": "interaction_finished", "prompt_version": "v1"}}}, "alerts": {}, "sheets": {"spreadsheet_id": "ficticia"}, "crm": {}, "rules": {}})
JOB_COLS = "job_id workspace_id output last_role customer_message_ids transferred human_replied previous_ids"


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(value) -> str:
    if value is None:
        return "NULL"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    assert "$q$" not in text
    return f"$q${text}$q$"


def call(path: pathlib.Path, columns: str, *params) -> list[dict]:
    """Executa a consulta como o node Postgres faz (parâmetros à parte) e devolve as linhas como dicionários."""
    query = path.read_text(encoding="utf-8").strip().rstrip(";")
    args = f"({', '.join(lit(p) for p in params)})" if params else ""
    out = sql(f"\\pset null '~'\nPREPARE s AS {query};\nEXECUTE s{args};\nDEALLOCATE s;")
    names = columns.split()
    return [dict(zip(names, line.split("|"))) for line in out.splitlines() if line.count("|") >= len(names) - 1]


def answer(**k) -> dict:
    return {"subject": "Agente parado", "outcome": "unresolved", "pending": "company", "severity": "high", "justification": "O agente parou.", "dissatisfaction": [], "repeats": None,
            "confidence": 0.9, "evidence": [{"message_id": "I1-0", "quote": "meu agente parou"}], **k}


def service(iid, chat="C1", ws=WS, ended=60, last="user", human=False, transfer=False, days=0) -> str:
    """Atendimento de 10 min encerrado há `ended` minutos (+ `days` dias): cliente, empresa e, se last='user', o cliente de novo."""
    at = f"now() - interval '{days} days {ended} minutes'"
    rows = [("user", 10, "NULL"), ("assistant", 5, "'U1'" if human else "NULL")] + ([("user", 0, "NULL")] if last == "user" else [])
    return (f"INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at, transfer_at, resolved_at) VALUES ('{ws}', '{iid}', '{chat}', 'AG', 'RESOLVED', "
            f"{at} - interval '10 minutes', {at + ' - interval ' + chr(39) + '4 minutes' + chr(39) if transfer else 'NULL'}, {at});"
            f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, human_user_id, source) VALUES "
            + ", ".join(f"('{ws}', '{iid}-{i}', '{chat}', '{r}', 'TEXT', 'texto', {at} - interval '{m} minutes', {h}, 'api')" for i, (r, m, h) in enumerate(rows)) + ";")


def done(iid, output, ws=WS) -> str:
    """Análise pronta, como o ANALISTA | EXECUTOR deixaria."""
    return (f"WITH r AS (INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
            f"VALUES ('{ws}', 'unresolved', 'v1', '{ws}', 'AN', gen_random_uuid()::text, 1, true, true, {lit(output)}::jsonb) RETURNING id) "
            f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at) "
            f"SELECT '{ws}', 'unresolved', 'interaction', '{iid}', now(), now(), 'done', id, clock_timestamp() FROM r;")


def jobs(ws="") -> list[dict]:
    rows = call(ATE / "unresolved-jobs.sql", JOB_COLS, ws, "50")
    for r in rows:
        r.update(output=None if r["output"] == "~" else json.loads(r["output"]), transferred=r["transferred"] == "t", human_replied=r["human_replied"] == "t",
                 customer_message_ids=json.loads(r["customer_message_ids"]), previous_ids=json.loads(r["previous_ids"]))
    return rows


def evaluate(rows) -> list[dict | None]:
    return json.loads(subprocess.run(["node", "-e", JS], input=json.dumps(rows, ensure_ascii=False), capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True).stdout)


def run_all(ws="") -> list[dict]:
    """O caminho do workflow: análises novas → regra → banco."""
    rows = jobs(ws)
    return [call(ATE / "unresolved-apply.sql", "consumed opened changes", r["workspace_id"], r["job_id"], "" if c is None else c)[0] for r, c in zip(rows, evaluate(rows))]


def decide(*items, ws=WS) -> list[str]:
    row = call(ATE / "unresolved-decide.sql", "workspace_id applied changes", ws, [{"id": i, "decision": d, "by": b} for i, d, b in items])[0]
    applied = json.loads(row["applied"])
    assert int(row["changes"]) == len(applied)
    return applied


def queue(ws=WS) -> dict:
    row = call(ATE / "unresolved-queue.sql", "workspace_id has_sheet cases", ws)[0]
    return {"has_sheet": row["has_sheet"], "cases": json.loads(row["cases"])}


def schedule() -> str:
    call(CORE / "analysis-schedule.sql", "a b c d")
    return sql("SELECT string_agg(subject_id || ':' || status, ' ' ORDER BY id) FROM analysis_jobs")


class UnresolvedTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE cases, analyst_runs, analysis_jobs, messages, interactions, interaction_events, identity_links, chats, contacts, agents, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}'); INSERT INTO agents (workspace_id, agent_id, name, role) VALUES ('{w}', 'AG', 'Suporte', 'analyzed');"
                      f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, '{CONFIG}', 'teste');"
                      f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{w}', 'K1', 'Maria Teste', '+5511900001234'), ('{w}', 'K2', 'Maria Teste', NULL);"
                      f"INSERT INTO chats (workspace_id, chat_id, context_id, contact_id, chat_type, agent_id, synced_at, messages_synced_at, last_message_at) VALUES "
                      f"('{w}', 'C1', 'X1', 'K1', 'Z_API', 'AG', now(), now(), now()), ('{w}', 'C2', 'X2', 'K2', 'WIDGET', 'AG', now(), now(), now()), ('{w}', 'C3', 'X3', NULL, NULL, 'AG', now(), now(), now());" for w in (WS, OTHER)))

    def test_facts_per_service(self):
        """Quem falou por último, transferência, resposta de pessoa e mensagens do cliente, só dentro do atendimento."""
        sql(service("I1") + service("I2", "C2", last="assistant", transfer=True, human=True) + service("I3", "C3", transfer=True)
            + service("I4", ended=30, last="assistant") + "".join(done(i, answer()) for i in ("I1", "I2", "I3", "I4"))
            # Pessoa respondeu antes do horário de transferência registrado (visto em dado real): conta como resposta.
            + "UPDATE messages SET sent_at = sent_at - interval '3 minutes' WHERE message_id = 'I2-1';")
        got = {j["customer_message_ids"][0][:2]: (j["last_role"], j["transferred"], j["human_replied"], j["customer_message_ids"]) for j in jobs()}
        self.assertEqual(got, {"I1": ("user", False, False, ["I1-0", "I1-2"]), "I2": ("assistant", True, True, ["I2-0"]),
                               "I3": ("user", True, False, ["I3-0", "I3-2"]), "I4": ("assistant", False, False, ["I4-0"])})
        # onTransfer não traz o atendimento: vale o da mesma conversa, dentro do período.
        sql(f"INSERT INTO interaction_events (workspace_id, dedupe_key, event_type, context_id, occurred_at, received_at) VALUES ('{WS}', 'e1', 'onTransfer', 'X1', now() - interval '35 minutes', now()), "
            f"('{WS}', 'e2', 'onTransfer', 'X2', now() - interval '65 minutes', now()), ('{OTHER}', 'e3', 'onTransfer', 'X1', now() - interval '65 minutes', now())")
        self.assertEqual([j["transferred"] for j in jobs()], [False, True, True, True], "só o I4 teve transferência no período dele")

    def test_transfer_without_webhook_and_takeover_without_reply(self):
        """transferAt só aparece quando alguém assume: o pedido vem da notificação da conversa. Assumir sem escrever não é responder."""
        note = lambda i, kind, person="NULL": (f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, notification_type, sent_at, human_user_id, source) SELECT '{WS}', '{i}-{kind}', chat_id, 'system', 'NOTIFICATION', "
                                               f"'{kind}', resolved_at - interval '3 minutes', {person}, 'api' FROM interactions WHERE interaction_id = '{i}' AND workspace_id = '{WS}';")
        sql(service("I1") + service("I2", "C2") + service("I3", "C3", human=True) + "".join(done(i, answer()) for i in ("I1", "I2", "I3"))
            + note("I1", "TRANSFER_QUEUE") + note("I2", "START_INTERACTION_HUMAN", "'U1'") + note("I2", "TRANSFER_AGENT") + note("I3", "TRANSFER_QUEUE"))
        self.assertEqual({j["customer_message_ids"][0][:2]: (j["transferred"], j["human_replied"]) for j in jobs()}, {"I1": (True, False), "I2": (False, False), "I3": (True, True)})

    def test_opens_once_with_history(self):
        sql(service("I1") + service("I1", ws=OTHER) + done("I1", answer()))
        self.assertEqual(run_all(), [{"consumed": "1", "opened": "1", "changes": "1"}])
        self.assertEqual(run_all(), [], "análise aproveitada não volta")
        self.assertEqual(sql("SELECT workspace_id || ':' || subject_id || ':' || status || ':' || severity || ':' || signals::text || ':' || topic || ':' || (evidence->0->>'quote') FROM cases"),
                         f"{WS}:I1:open:high:" + "{unanswered}:Agente parado:meu agente parou")
        self.assertEqual(sql("SELECT status || ':' || changed_by FROM case_changes"), "open:ai")
        sql(done("I1", answer(severity="low")))
        self.assertEqual(run_all()[0]["opened"], "0", "um caso por atendimento")
        sql(service("I2", ended=30) + service("I3", ended=20) + done("I2", answer(outcome="resolved")) + done("I3", answer()) + "UPDATE analyst_runs SET output = NULL WHERE id = (SELECT max(id) FROM analyst_runs);")
        self.assertEqual([r["opened"] for r in run_all()], ["0", "0"], "resolvido e resposta expurgada: nada, sem travar a fila")
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs WHERE consumed_at IS NULL"), "0")

    def test_same_subject_within_seven_days(self):
        """A pessoa volta por outro canal: o elo da identidade única liga os dois contatos."""
        sql(service("I0", days=6) + service("IV", days=8) + service("IX", "C3", days=1) + service("I1", "C2") + "".join(done(i, answer(outcome="resolved", subject=s)) for i, s in (("I0", "Agente parado"), ("IV", "Velho"), ("IX", "Outra pessoa"))))
        sql("UPDATE analysis_jobs SET consumed_at = now()")
        subject = lambda: json.loads(call(CORE / "analysis-subjects.sql", "job a b c d e f messages rules record",  # noqa: E731
                                          [{"job_id": 1, "workspace_id": WS, "job_type": "unresolved", "subject_type": "interaction", "subject_id": "I1"}], "200")[0]["record"])["previous_services"]
        self.assertEqual(subject(), [], "ainda não se sabe que é a mesma pessoa")
        sql(f"INSERT INTO identity_links (workspace_id, contact_id, person_id, method, linked_by) SELECT '{WS}', k, p, 'exact_phone', 'auto' FROM gen_random_uuid() p, unnest(ARRAY['K1', 'K2']) k")
        got = subject()
        self.assertEqual([(p["id"], p["subject"], p["outcome"]) for p in got], [("I0", "Agente parado", "resolved")], "só os da pessoa e dos últimos 7 dias")
        sql(done("I1", answer(repeats="I0")))
        self.assertEqual(jobs()[0]["previous_ids"], ["I0"])
        run_all()
        self.assertEqual(sql("SELECT signals::text || ':' || repeats_subject_id FROM cases"), "{unanswered,returned}:I0")
        self.assertIsNotNone(queue()["cases"][0]["repeats_ended_at"])

    def test_schedule_one_at_a_time_after_sync(self):
        sql(service("I1", ended=50) + service("I2", ended=30) + service("I3", "C2", ended=20) + f"UPDATE chats SET synced_at = now() - interval '25 minutes' WHERE workspace_id = '{WS}' AND chat_id = 'C2';")
        self.assertEqual(schedule(), "I1:pending", "C1: só o mais antigo; C2: ainda não sincronizada depois do fim")
        sql("UPDATE chats SET synced_at = now()")
        self.assertEqual(schedule(), "I1:pending I3:pending")
        sql("UPDATE analysis_jobs SET status = 'running' WHERE subject_id = 'I1'")
        self.assertEqual(schedule(), "I1:running I3:pending")
        # Falha transitória fecha um job e abre outro: o atendimento seguinte continua esperando.
        sql("UPDATE analysis_jobs SET status = 'skipped' WHERE subject_id = 'I1'; INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at) SELECT workspace_id, job_type, subject_type, subject_id, covered_until, now() FROM analysis_jobs WHERE subject_id = 'I1'")
        self.assertEqual(schedule(), "I1:skipped I3:pending I1:pending")
        sql("UPDATE analysis_jobs SET status = 'failed' WHERE status = 'pending' AND subject_id = 'I1'")
        self.assertEqual(schedule(), "I1:skipped I3:pending I1:failed I2:pending", "falhou de vez: a fila da conversa anda")
        sql("UPDATE interactions SET chat_id = NULL WHERE interaction_id = 'I3'; DELETE FROM analysis_jobs")
        self.assertEqual(schedule(), "I1:pending", "sem conversa conhecida, espera a sincronização")

    def test_people_decide(self):
        sql(service("I1") + service("I2", "C2") + service("I1", ws=OTHER) + done("I1", answer()) + done("I2", answer()) + done("I1", answer(), OTHER))
        run_all()
        a, b = sql(f"SELECT string_agg(id::text, ' ' ORDER BY id) FROM cases WHERE workspace_id = '{WS}'").split()
        other = sql(f"SELECT id FROM cases WHERE workspace_id = '{OTHER}'")
        self.assertEqual(decide((a, "in_progress", "Ana"), (b, "false_positive", "Bia"), (other, "resolved", "Ana"), (a, "excluir", "Ana")), [a, b])
        self.assertEqual(decide((a, "in_progress", "Ana"), (b, "resolved", " ")), [], "repetir ou não dizer quem: nada")
        self.assertEqual(decide((a, "resolved", "Ana"), (b, "open", "Bia")), [a, b], "dá para reabrir")
        self.assertEqual(sql(f"SELECT string_agg(status || ':' || changed_by, ' ' ORDER BY id) FROM case_changes WHERE case_id = {a}"), "open:ai in_progress:Ana resolved:Ana")
        self.assertEqual(sql(f"SELECT status FROM cases WHERE id = {other}"), "open", "o outro cliente não foi tocado")

    def test_queue_and_alert_mark(self):
        sql(service("I1") + service("I2", "C2") + service("I3", "C3") + service("I4", "C3", ended=30) + "".join(done(i, answer()) for i in ("I1", "I2", "I3", "I4")))
        run_all()
        sql("UPDATE cases SET created_at = now() - interval '91 days' WHERE subject_id = 'I2'; UPDATE cases SET status = 'resolved', decided_by = 'Ana', decided_at = now() - interval '31 days' WHERE subject_id = 'I3'")
        q = queue()
        self.assertEqual(q["has_sheet"], "t")
        self.assertEqual(len(q["cases"]), 2, "I2 é velho demais e I3 foi decidido há mais de 30 dias")
        c = q["cases"][0]
        self.assertEqual((c["contact"], c["agent_name"], c["alerted_at"]), ({"name": "Maria Teste", "tail": "1234", "channels": ["Z_API"]}, "Suporte", None))
        self.assertEqual(q["cases"][1]["contact"], {"name": None, "tail": None, "channels": []}, "conversa sem contato")
        mark = [{"workspace_id": WS, "case_id": str(c["case_id"])}, {"workspace_id": OTHER, "case_id": str(q["cases"][1]["case_id"])}]
        self.assertEqual([call(ATE / "unresolved-alerted.sql", "marked", mark)[0] for _ in range(2)], [{"marked": "1"}, {"marked": "0"}])
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertEqual((call(ATE / "unresolved-queue.sql", "w s c", WS), jobs()), ([], []), "cliente inativo não entra")

    def test_week(self):
        sql(service("I1", days=7) + service("I2", "C2", days=7) + service("I3", "C3", days=14) + service("I4", ended=1) + service("I5", days=7, ended=90)
            + "".join(done(i, answer(outcome=o)) for i, o in (("I1", "unresolved"), ("I2", "resolved"), ("I3", "unresolved"), ("I4", "unresolved"))))
        run_all()
        r = call(ATE / "unresolved-week.sql", "ws start end analyzed previous_analyzed previous_cases cases", WS)[0]
        self.assertEqual((r["analyzed"], r["previous_analyzed"], r["previous_cases"]), ("2", "1", "1"), "I5 não foi analisado; I4 é desta semana")
        self.assertEqual(json.loads(r["cases"]), [{"severity": "high", "status": "open", "signals": ["unanswered"], "topic": "Agente parado"}])
        monday = sql("SELECT to_char(date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') - interval '7 days', 'YYYY-MM-DD')")
        self.assertEqual(r["start"], monday)
        sql(f"UPDATE tenant_configs SET config = config - 'sheets' || '{{\"sheets\": {{}}}}' WHERE workspace_id = '{OTHER}'")
        self.assertEqual(call(ATE / "unresolved-week.sql", "ws start end analyzed previous_analyzed previous_cases cases", OTHER), [], "sem planilha não há onde gravar")

    def test_concurrent_apply(self):
        sql(service("I1") + done("I1", answer()))
        row = jobs()[0]
        payload = evaluate([row])[0]
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            got = list(pool.map(lambda _: call(ATE / "unresolved-apply.sql", "consumed opened changes", WS, row["job_id"], payload)[0], range(4)))
        for column in ("consumed", "opened", "changes"):
            self.assertEqual(sorted(g[column] for g in got), ["0", "0", "0", "1"], column)

    def test_constraints(self):
        base = f"INSERT INTO cases (workspace_id, case_type, subject_type, subject_id, chat_id, severity, signals, topic, justification, analyst_run_id{{}}) VALUES ('{WS}', 'unresolved', 'interaction', 'I9', 'C1', 'high', {{}}, 't', 'j', 1{{}})"
        for extra, signals, values in (("", "'{}'", ""), ("", "'{inventado}'", ""), ("", "'{returned}'", ""), (", status", "'{unanswered}'", ", 'resolved'"), (", repeats_subject_id", "'{unanswered}'", ", 'I0'")):
            with self.assertRaises(PgError, msg=(extra, signals)):
                sql(base.format(extra, signals, values))
        sql(base.format("", "'{unanswered}'", ""))

    def test_retention(self):
        sql(service("I1") + service("I2", "C2") + done("I1", answer()) + done("I2", answer()))
        run_all()
        sql("UPDATE cases SET created_at = now() - interval '13 months' WHERE subject_id = 'I1'")
        for f in ("retention-preview.sql", "retention-purge.sql"):
            text = (CORE / f).read_text(encoding="utf-8").strip().rstrip(";")
            types = "12, '', 100" if "$3" in text else "12, ''"
            out = sql(f"\\x on\nPREPARE s AS {text};\nEXECUTE s({types});")
            self.assertEqual([line.split("|")[1].strip() for line in out.splitlines() if line.split("|")[0].strip() == "cases"], ["1"], f)
        self.assertEqual(sql("SELECT string_agg(concat_ws(':', subject_id, topic, justification, evidence::text, severity, signals::text), ' ; ' ORDER BY subject_id) FROM cases"),
                         'I1:[]:high:{unanswered} ; I2:Agente parado:O agente parou.:[{"quote": "meu agente parou", "message_id": "I1-0"}]:high:{unanswered}')
        self.assertEqual([c["topic"] for c in queue()["cases"]], ["Agente parado"], "caso expurgado sai da planilha")
        sql(f"UPDATE chats SET chat_id = 'anon-1' WHERE workspace_id = '{WS}' AND chat_id = 'C2'")
        self.assertEqual(sql("SELECT chat_id FROM cases WHERE subject_id = 'I2'"), "anon-1", "a troca do identificador chega ao caso")

    def test_volume(self):
        sql(f"INSERT INTO contacts (workspace_id, contact_id) SELECT '{WS}', 'V' || g FROM generate_series(1, 5000) g;"
            f"INSERT INTO chats (workspace_id, chat_id, contact_id, agent_id, synced_at, messages_synced_at, last_message_at) SELECT '{WS}', 'V' || g, 'V' || g, 'AG', now(), now(), now() FROM generate_series(1, 5000) g;"
            f"INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at, resolved_at) SELECT '{WS}', g || '-' || k, 'V' || g, 'AG', 'RESOLVED', now() - k * interval '20 hours' - interval '1 hour', now() - k * interval '20 hours' - interval '50 minutes' FROM generate_series(1, 5000) g, generate_series(0, 5) k;"
            f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) SELECT '{WS}', g || '-' || k, 'V' || g, CASE WHEN k % 2 = 0 THEN 'user' ELSE 'assistant' END, 'TEXT', 'oi', now() - interval '55 minutes', 'api' FROM generate_series(1, 5000) g, generate_series(0, 5) k;"
            f"INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) SELECT '{WS}', 'unresolved', 'v1', '{WS}', 'AN', interaction_id, 1, true, true, {lit(answer())}::jsonb FROM interactions;"
            f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at, consumed_at) SELECT '{WS}', 'unresolved', 'interaction', context_id, now(), now(), 'done', id, now(), CASE WHEN context_id NOT LIKE '%-0' THEN now() END FROM analyst_runs;"
            f"INSERT INTO cases (workspace_id, case_type, subject_type, subject_id, chat_id, severity, signals, topic, justification, analyst_run_id) SELECT '{WS}', 'unresolved', 'interaction', interaction_id, chat_id, 'high', '{{unanswered}}', 't', 'j', 1 FROM interactions WHERE interaction_id NOT LIKE '%-0'; ANALYZE;")
        subject = [{"job_id": g, "workspace_id": WS, "job_type": "unresolved", "subject_type": "interaction", "subject_id": f"{g}-0"} for g in (1, 2, 3)]
        for path, params in ((ATE / "unresolved-jobs.sql", ["", "50"]), (ATE / "unresolved-queue.sql", [""]), (ATE / "unresolved-week.sql", [""]), (CORE / "analysis-schedule.sql", []), (CORE / "analysis-subjects.sql", [subject, "200"])):
            args = f"({', '.join(lit(p) for p in params)})" if params else ""
            ms = float(sql(f"\\timing on\nPREPARE s AS {path.read_text(encoding='utf-8').strip().rstrip(';')};\nEXECUTE s{args};").split("Time:")[-1].split()[0].replace(",", "."))
            print(f"  {path.name} com 30.000 atendimentos: {ms:.0f} ms", file=sys.stderr)
            self.assertLess(ms, 5000, path.name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
