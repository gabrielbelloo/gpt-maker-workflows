"""Testes do radar de intenção (migração 0011, radar-*.sql, analysis-subjects.sql) com a lógica real de src/radar.js (D-073).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_radar. Dados fictícios.
As consultas e o código são os mesmos embutidos em GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE.
Uso: python -I tests/db/test_radar.py
"""
from __future__ import annotations

import concurrent.futures
import json
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import PgError, psql  # noqa: E402

TEST_DB = "gptm_intel_test_radar"
WS, OTHER = "WSRAD1", "WSRAD2"
CORE, VEND = REPO / "workflows" / "core" / "sql", REPO / "workflows" / "vendedor" / "sql"
RESULT = ("const R=require('./workflows/vendedor/src/radar.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{"
          "const x=JSON.parse(t);const r=R.radarResult(x.output,x.rules);console.log(r?JSON.stringify(r):'')})")
RULES = {"intent": {"hot_score": 70, "products": ["Agente Pro"]}}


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
    out = sql(f"\\pset null '~'\nPREPARE s AS {query};\nEXECUTE s({', '.join(lit(p) for p in params)});\nDEALLOCATE s;")
    names = columns.split()
    return [dict(zip(names, line.split("|"))) for line in out.splitlines() if line.count("|") >= len(names) - 1]


def sig(kind, value, mid="M1"):
    return {"kind": kind, "value": value, "confidence": 0.9, "evidence": [{"message_id": mid, "quote": f"trecho {value}"}]}


def answer(score, stage, *signals):
    return {"score": score, "stage": stage, "confidence": 0.8, "evidence": [{"message_id": "M1", "quote": "oi quero"}], "signals": list(signals)}


def job(output, chat="C1", ago=60, ws=WS, task="intent", status="done") -> str:
    """Análise pronta cobrindo as mensagens até `ago` minutos atrás."""
    run_id = sql(f"INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
                 f"VALUES ('{ws}', '{task}', 'v1', '{ws}', 'AG', gen_random_uuid()::text, 1, true, true, {lit(output)}::jsonb) RETURNING id").splitlines()[0]
    return sql(f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at) "
               f"VALUES ('{ws}', '{task}', 'chat', '{chat}', now() - interval '{ago} minutes', now(), '{status}', {run_id}, now()) RETURNING id").splitlines()[0]


def result(output, rules=RULES["intent"]) -> str:
    r = subprocess.run(["node", "-e", RESULT], input=json.dumps({"output": output, "rules": rules}, ensure_ascii=False), capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True)
    return r.stdout.strip()


def apply(output, chat="C1", ago=60, ws=WS) -> dict:
    return apply_job(job(output, chat, ago, ws), result(output), ws)


def apply_job(job_id, payload, ws=WS) -> dict:
    row = call(VEND / "radar-apply.sql", "consumed opened updated signals changes", ws, job_id, payload)[0]
    return {k: int(v) for k, v in row.items()}


def opps(ws=WS, chat="C1") -> list[dict]:
    out = sql(f"SELECT COALESCE(jsonb_agg(to_jsonb(o) ORDER BY id), '[]') FROM opportunities o WHERE workspace_id = '{ws}' AND chat_id = '{chat}'")
    return json.loads(out)


def queue(ws=WS) -> list[dict]:
    rows = call(VEND / "radar-queue.sql", "workspace_id has_sheet rules opportunities", ws)
    return json.loads(rows[0]["opportunities"])


def decide(*decisions, ws=WS) -> list[str]:
    return json.loads(call(VEND / "radar-decide.sql", "workspace_id applied changes", ws, list(decisions))[0]["applied"])


class RadarTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        config = json.dumps({"shadow_mode": True, "analysis": {}, "alerts": {}, "sheets": {}, "crm": {}, "rules": RULES})
        sql("TRUNCATE opportunities, analyst_runs, analysis_jobs, messages, chats, contacts, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}'); "
                      f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, '{config}', 'teste');"
                      f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{w}', 'K1', 'Maria Teste', '+5511900001234');"
                      f"INSERT INTO chats (workspace_id, chat_id, contact_id, chat_type) VALUES ('{w}', 'C1', 'K1', 'Z_API'), ('{w}', 'C2', NULL, NULL);" for w in (WS, OTHER)))

    def test_opens_updates_and_keeps_history(self):
        self.assertEqual(apply(answer(50, "avaliando", sig("product", "agente pro")), ago=60), {"consumed": 1, "opened": 1, "updated": 0, "signals": 1, "changes": 1})
        first = opps()[0]
        self.assertEqual((first["score"], first["stage"], first["status"], first["hot_at"]), (50, "avaliando", "open", None))
        self.assertEqual(queue(), [], "abaixo da nota de corte não aparece na planilha")
        self.assertEqual(apply(answer(70, "negociando", sig("budget", "500"), sig("deadline", "sexta")), ago=30), {"consumed": 1, "opened": 0, "updated": 1, "signals": 2, "changes": 1})
        shown = queue()
        self.assertEqual([(o["score"], o["stage"], [s["kind"] for s in o["signals"]]) for o in shown], [(70, "negociando", ["budget", "deadline"])], "só os sinais da última análise")
        self.assertEqual(shown[0]["contact"], {"name": "Maria Teste", "tail": "1234", "channels": ["Z_API"]})
        apply(answer(70, "negociando"), ago=20)
        self.assertEqual(sql("SELECT string_agg(score || ':' || stage || ':' || changed_by, ',' ORDER BY id) FROM opportunity_changes"), "50:avaliando:ai,70:negociando:ai", "nota igual não entra no histórico")
        self.assertEqual(sql("SELECT count(*) FROM opportunity_signals"), "3", "os sinais antigos ficam guardados")

    def test_cools_down_but_stays_visible(self):
        apply(answer(90, "pronto", sig("closing", "link")), ago=60)
        apply(answer(0, None), ago=30)
        self.assertEqual([(o["score"], o["stage"], o["signals"]) for o in queue()], [(0, None, [])])

    def test_no_interest_opens_nothing(self):
        self.assertEqual(apply(answer(0, None)), {"consumed": 1, "opened": 0, "updated": 0, "signals": 0, "changes": 0})
        self.assertEqual(apply_job(job(None), ""), {"consumed": 1, "opened": 0, "updated": 0, "signals": 0, "changes": 0}, "resposta expurgada")
        self.assertEqual(opps(), [])

    def test_repeating_the_same_job_changes_nothing(self):
        out = answer(80, "pronto", sig("closing", "link"))
        j = job(out)
        self.assertEqual(apply_job(j, result(out))["opened"], 1)
        self.assertEqual(apply_job(j, result(out)), {"consumed": 0, "opened": 0, "updated": 0, "signals": 0, "changes": 0})

    def test_older_analysis_does_not_overwrite(self):
        apply(answer(90, "pronto"), ago=10)
        self.assertEqual(apply(answer(20, "curioso"), ago=60), {"consumed": 1, "opened": 0, "updated": 0, "signals": 0, "changes": 0})
        self.assertEqual(opps()[0]["score"], 90)

    def test_two_executions_at_once(self):
        out = answer(80, "pronto", sig("closing", "link"))
        j, payload = job(out), result(out)
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            got = list(pool.map(lambda _: apply_job(j, payload), range(4)))
        self.assertEqual(sum(g["consumed"] for g in got), 1)
        self.assertEqual((len(opps()), sql("SELECT count(*) FROM opportunity_signals")), (1, "1"))

    def test_close_reopen_and_new_opportunity(self):
        apply(answer(90, "pronto"), ago=60)
        first = str(opps()[0]["id"])
        self.assertEqual(decide({"id": first, "decision": "won", "by": "Ana"}), [first])
        self.assertEqual(decide({"id": first, "decision": "won", "by": "Ana"}), [], "repetir não muda nada")
        self.assertEqual([(o["status"], o["closed_by"]) for o in queue()], [("won", "Ana")])
        self.assertEqual(apply(answer(95, "pronto"), ago=5)["opened"], 0, "análise que só cobre mensagens de antes do fechamento")
        sql("UPDATE opportunities SET closed_at = now() - interval '10 minutes'")
        self.assertEqual(apply(answer(40, "avaliando"), ago=1)["opened"], 1, "interesse novo depois do fechamento abre outra")
        self.assertEqual(decide({"id": first, "decision": "open", "by": "Ana"}), [], "não reabre com outra aberta")
        second = str(opps()[1]["id"])
        self.assertEqual(decide({"id": second, "decision": "lost", "by": "Bia"}), [second])
        self.assertEqual(decide({"id": first, "decision": "open", "by": "Ana"}, {"id": second, "decision": "open", "by": "Ana"}), [second], "duas do mesmo chat no mesmo pedido: só a mais nova")
        self.assertEqual(sql(f"SELECT string_agg(status || ':' || changed_by, ',' ORDER BY id) FROM opportunity_changes WHERE opportunity_id = {second}"), "open:ai,lost:Bia,open:Ana")

    def test_decision_needs_a_person_and_the_right_client(self):
        apply(answer(90, "pronto"))
        oid = str(opps()[0]["id"])
        self.assertEqual(decide({"id": oid, "decision": "won", "by": " "}), [])
        self.assertEqual(decide({"id": oid, "decision": "won", "by": "Ana"}, ws=OTHER), [])
        self.assertEqual(decide({"id": oid, "decision": "stalled", "by": "Ana"}), [])
        self.assertEqual(opps()[0]["status"], "open")

    def test_clients_do_not_mix(self):
        out = answer(90, "pronto", sig("closing", "link"))
        j = job(out)
        self.assertEqual(apply_job(j, result(out), OTHER)["consumed"], 0, "job de outro cliente")
        apply(out, ws=OTHER)
        self.assertEqual((opps(), len(opps(OTHER)), queue(), len(queue(OTHER))), ([], 1, [], 1))
        self.assertEqual([r["workspace_id"] for r in call(VEND / "radar-jobs.sql", "job_id workspace_id output rules", "", "50")], [WS])

    def test_jobs_queue(self):
        keep = job(answer(10, "curioso"))
        job(answer(10, "curioso"), task="crm_extract")
        job(answer(10, "curioso"), chat="C2", status="failed")
        rows = call(VEND / "radar-jobs.sql", "job_id workspace_id output rules", None, "50")
        self.assertEqual([r["job_id"] for r in rows], [keep], "só a tarefa intent, só concluída")
        self.assertEqual(json.loads(rows[0]["rules"]), RULES["intent"])
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertEqual(call(VEND / "radar-jobs.sql", "job_id workspace_id output rules", None, "50"), [], "cliente inativo")

    def test_alert_marks(self):
        apply(answer(90, "pronto"))
        oid = opps()[0]["id"]
        marks = [{"workspace_id": WS, "opportunity_id": str(oid), "stage": "pronto"}, {"workspace_id": OTHER, "opportunity_id": str(oid), "stage": "negociando"}]
        self.assertEqual([call(VEND / "radar-alerted.sql", "marked", marks)[0]["marked"] for _ in range(2)], ["1", "0"])
        self.assertEqual(opps()[0]["alerted_stages"], ["pronto"])

    def test_queue_window(self):
        for chat in ("C1", "C2"):
            apply(answer(90, "pronto"), chat=chat)
        self.assertEqual([o["contact"]["channels"] for o in queue()], [["Z_API"], []], "conversa sem contato nem canal também aparece")
        sql("UPDATE opportunities SET last_customer_message_at = now() - interval '91 days' WHERE chat_id = 'C1'")
        sql("UPDATE opportunities SET status = 'lost', closed_by = 'Ana', closed_at = now() - interval '31 days' WHERE chat_id = 'C2'")
        self.assertEqual(queue(), [])

    def test_transcript_after_closing(self):
        sql(f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES "
            f"('{WS}', 'M1', 'C1', 'user', 'TEXT', 'paguei', now() - interval '3 hours', 'api'), ('{WS}', 'M2', 'C1', 'user', 'TEXT', 'quero mais um', now() - interval '1 hour', 'api')")
        apply(answer(90, "pronto"), ago=180)
        subject = lambda task: [m["id"] for m in json.loads(call(CORE / "analysis-subjects.sql", "job_id a b c d e f messages task_rules",
            [{"job_id": 1, "workspace_id": WS, "job_type": task, "subject_type": "chat", "subject_id": "C1"}], "200")[0]["messages"])]
        self.assertEqual(subject("intent"), ["M1", "M2"], "oportunidade aberta: conversa inteira")
        decide({"id": str(opps()[0]["id"]), "decision": "won", "by": "Ana"})
        sql("UPDATE opportunities SET closed_at = now() - interval '2 hours'")
        self.assertEqual((subject("intent"), subject("crm_extract"), subject("voc")), (["M2"], ["M2"], ["M1", "M2"]), "só as tarefas comerciais recortam")

    def test_chat_id_change_and_deletion_follow(self):
        apply(answer(90, "pronto", sig("closing", "link")))
        sql(f"UPDATE chats SET chat_id = 'C-anon' WHERE workspace_id = '{WS}' AND chat_id = 'C1'")
        self.assertEqual((opps(), len(opps(chat="C-anon"))), ([], 1), "a troca do identificador pela retenção chega sozinha")
        sql(f"DELETE FROM chats WHERE workspace_id = '{WS}' AND chat_id = 'C-anon'")
        self.assertEqual(sql("SELECT (SELECT count(*) FROM opportunities) + (SELECT count(*) FROM opportunity_signals) + (SELECT count(*) FROM opportunity_changes)"), "0")
        self.assertEqual(apply(answer(90, "pronto"), chat="C-anon"), {"consumed": 1, "opened": 0, "updated": 0, "signals": 0, "changes": 0}, "chat apagado não prende a fila")

    def test_database_rules(self):
        insert = f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at{{}}) VALUES ('{WS}', 'C1', {{}}, 'pronto', 1, now(){{}})"
        sql(insert.format("", 90, ""))
        for cols, score, vals in [("", 90, ""), ("", 101, ""), (", status", 90, ", 'won'"), (", closed_by, closed_at", 90, ", 'Ana', now()")]:
            with self.assertRaises(PgError):
                sql(insert.format(cols, score, vals))

    def test_queue_is_fast_with_volume(self):
        sql(f"INSERT INTO chats (workspace_id, chat_id, chat_type) SELECT '{WS}', 'V' || g, 'Z_API' FROM generate_series(1, 20000) g;"
            f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at, hot_at) SELECT '{WS}', 'V' || g, 80, 'pronto', g, now() - g * interval '1 second', now() FROM generate_series(1, 20000) g;"
            f"INSERT INTO opportunity_signals (workspace_id, opportunity_id, analyst_run_id, kind, value, evidence_message_id, evidence_quote) SELECT workspace_id, id, analyst_run_id, 'closing', 'link', 'M', 'link' FROM opportunities; ANALYZE;")
        self.assertEqual(len(queue()), 500)


if __name__ == "__main__":
    unittest.main(verbosity=2)
