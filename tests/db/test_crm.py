"""Testes do registro comercial (migração 0012, crm-*.sql, analysis-schedule.sql, analysis-subjects.sql) com a lógica real de src/crm.js (D-074).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_crm_<pid>. Dados fictícios.
As consultas e o código são os mesmos embutidos em GPTM | VENDEDOR | CRM AUTOMATICO | EXTRACAO.
Uso: python -I tests/db/test_crm.py [CrmTest.test_...]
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

TEST_DB = f"gptm_intel_test_crm_{os.getpid()}"  # um banco por processo: partes da suíte podem rodar ao mesmo tempo
WS, OTHER = "WSCRM1", "WSCRM2"
CORE, VEND = REPO / "workflows" / "core" / "sql", REPO / "workflows" / "vendedor" / "sql"
PLAN = ("const C=require('./workflows/vendedor/src/crm.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{"
        "const p=C.crmPlan(JSON.parse(t));console.log(p?JSON.stringify(p):'')})")
JOBS = "job_id workspace_id output rules opportunity_id fields suggestions messages"
TASKS = {"crm_extract": {"trigger": "opportunity_open", "prompt_version": "v1"}}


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
    out = sql(f"\\pset null '~'\nPREPARE s AS {query};\nEXECUTE s{'(' + ', '.join(lit(p) for p in params) + ')' if params else ''};\nDEALLOCATE s;")
    names = columns.split()
    return [{k: None if v == "~" else v for k, v in zip(names, line.split("|"))} for line in out.splitlines() if line.count("|") >= len(names) - 1]


def ex(field, value, mid="M1", confidence=0.9):
    return {"field": field, "value": value, "confidence": confidence, "evidence": [{"message_id": mid, "quote": f"trecho {mid}"}]}


def job(*fields, chat="C1", ago=60, ws=WS) -> str:
    """Análise pronta cobrindo as mensagens até `ago` minutos atrás."""
    run_id = sql(f"INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
                 f"VALUES ('{ws}', 'crm_extract', 'v1', '{ws}', 'AG', gen_random_uuid()::text, 1, true, true, {lit({'fields': list(fields)})}::jsonb) RETURNING id").splitlines()[0]
    return sql(f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at) "
               f"VALUES ('{ws}', 'crm_extract', 'chat', '{chat}', now() - interval '{ago} minutes', now(), 'done', {run_id}, now()) RETURNING id").splitlines()[0]


def pending(ws=WS) -> list[dict]:
    rows = call(VEND / "crm-jobs.sql", JOBS, ws, "50")
    for r in rows:
        for k in ("output", "rules", "fields", "suggestions", "messages"):
            r[k] = json.loads(r[k]) if r[k] else None
    return rows


def plan(row) -> str:
    r = subprocess.run(["node", "-e", PLAN], input=json.dumps(row, ensure_ascii=False), capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True)
    return r.stdout.strip()


def apply_plan(job_id, payload, ws=WS) -> dict:
    row = call(VEND / "crm-apply.sql", "consumed written changes suggested superseded", ws, job_id, payload)[0]
    return {k: int(v) for k, v in row.items()}


def run(ws=WS) -> dict:
    """Uma rodada do workflow, sem planilha: lê a fila, aplica a lógica e grava."""
    total = {"consumed": 0, "written": 0, "changes": 0, "suggested": 0, "superseded": 0}
    for row in pending(ws):
        for k, v in apply_plan(row["job_id"], plan(row), ws).items():
            total[k] += v
    return total


def fields(ws=WS) -> dict:
    return json.loads(sql(f"SELECT COALESCE(jsonb_object_agg(field, jsonb_build_array(value, source, updated_by)), '{{}}') FROM commercial_fields WHERE workspace_id = '{ws}'"))


def suggestions() -> list:
    return json.loads(sql("SELECT COALESCE(jsonb_agg(jsonb_build_array(field, value, status) ORDER BY id), '[]') FROM commercial_suggestions"))


def queue(ws=WS) -> list[dict]:
    return json.loads(call(VEND / "crm-queue.sql", "workspace_id has_sheet fields", ws)[0]["fields"])


def decide(field, decision, value="", by="Ana", ws=WS, seen=None) -> list[str]:
    """Decisão sobre a linha como ela está na fila (seen: texto da sugestão que a pessoa viu, se outro)."""
    item = next((x for x in queue(WS) if x["field"] == field), {})
    s = item.get("suggestion") or {}
    d = {"id": item.get("id", "?"), "opportunity_id": item.get("opportunity_id"), "field": field, "decision": decision, "value": value, "by": by, "suggestion_id": s.get("id"), "suggestion": seen or s.get("value")}
    return json.loads(call(VEND / "crm-decide.sql", "workspace_id applied changes closed", ws, [d])[0]["applied"])


class CrmTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        config = json.dumps({"shadow_mode": True, "crm": {}, "alerts": {}, "gptmaker": {"credential_key": "inexistente"}, "analysis": {"tasks": TASKS}, "sheets": {}, "rules": {"intent": {"products": ["Agente Pro"], "hot_score": 70}, "crm_extract": {"min_confidence": 0.8}}})
        sql("TRUNCATE opportunities, analyst_runs, analysis_jobs, messages, chats, contacts, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}');"
                      f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, '{config}', 'teste');"
                      f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{w}', 'K1', 'Maria Teste', '+5511900001234');"
                      f"INSERT INTO chats (workspace_id, chat_id, contact_id, chat_type) VALUES ('{w}', 'C1', 'K1', 'Z_API'), ('{w}', 'C2', NULL, NULL);"
                      f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES "
                      f"('{w}', 'M1', 'C1', 'user', 'TEXT', 'oi', now() - interval '60 minutes', 'api'), ('{w}', 'M2', 'C1', 'user', 'TEXT', 'mais', now() - interval '30 minutes', 'api'), "
                      f"('{w}', 'M3', 'C1', 'user', 'TEXT', 'depois', now() + interval '1 minute', 'api'), ('{w}', 'E1', 'C1', 'assistant', 'TEXT', 'ok', now() - interval '20 minutes', 'api');"
                      f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at, opened_at, hot_at) VALUES ('{w}', 'C1', 80, 'pronto', 1, now() - interval '30 minutes', now() - interval '1 hour', now());" for w in (WS, OTHER)))

    def test_writes_suggests_and_keeps_history(self):
        job(ex("product", "agente pro"), ex("budget", "até 500"), ex("deadline", "janeiro", confidence=0.5), ex("commitments", "enviar proposta", "E1"))
        self.assertEqual(run(), {"consumed": 1, "written": 3, "changes": 3, "suggested": 1, "superseded": 0})
        self.assertEqual(fields(), {"product": ["Agente Pro", "ai", "ai"], "budget": ["até 500", "ai", "ai"], "commitments": ["enviar proposta", "ai", "ai"]})
        self.assertEqual(suggestions(), [["deadline", "janeiro", "pending"]])
        job(ex("budget", "até 800", "M2"), ex("deadline", "até 15 de janeiro", "M2", 0.95), ago=30)
        self.assertEqual(run(), {"consumed": 1, "written": 2, "changes": 2, "suggested": 0, "superseded": 1}, "prazo confiável dispensa a sugestão")
        self.assertEqual(sql("SELECT value_before || '>' || value_after || ':' || changed_by || ':' || evidence_message_id || ':' || (analyst_run_id IS NOT NULL) FROM commercial_field_changes WHERE field = 'budget' ORDER BY id DESC LIMIT 1"),
                         "até 500>até 800:ai:M2:true")
        self.assertEqual(run()["consumed"], 0)

    def test_human_field_is_never_replaced(self):
        job(ex("budget", "até 500"))
        run()
        self.assertEqual(decide("budget", "correct", "até 800"), [queue()[0]["id"]])
        self.assertEqual(decide("budget", "correct", "até 800"), [], "repetir não muda nada")
        job(ex("budget", "até 900", "M2", 1), ago=30)
        self.assertEqual(run()["suggested"], 0, "o cliente disse antes da edição")
        forced = {"opportunity_id": queue()[0]["opportunity_id"], "suggestions": [], "writes": [{"field": "budget", "value": "até 999", "confidence": 1, "evidence_message_id": "M2", "evidence_quote": "x", "said_at": None}]}
        self.assertEqual(apply_plan(job(ago=20), forced)["written"], 0, "nem um plano errado passa pelo banco")
        self.assertEqual(fields()["budget"], ["até 800", "human", "Ana"])
        job(ex("budget", "até 900", "M3", 1), ago=0)
        self.assertEqual((run()["suggested"], fields()["budget"][0]), (1, "até 800"), "o que o cliente diz depois vira sugestão")
        self.assertEqual(sql("SELECT count(*) FROM commercial_field_changes WHERE field = 'budget'"), "2")

    def test_accept_reject_clear(self):
        job(ex("need", "vender mais", confidence=0.5), ex("deadline", "logo", confidence=0.4), ex("budget", "até 500"))
        run()
        self.assertEqual(decide("need", "accept", seen="outra coisa"), [], "a pessoa viu outro texto")
        self.assertEqual(len(decide("need", "accept")), 1)
        self.assertEqual(sql("SELECT source || ':' || updated_by || ':' || evidence_message_id FROM commercial_fields WHERE field = 'need'"), "human:Ana:M1")
        self.assertEqual((len(decide("deadline", "reject")), len(decide("budget", "clear"))), (1, 1))
        self.assertEqual((suggestions(), fields()["budget"]), ([["need", "vender mais", "accepted"], ["deadline", "logo", "rejected"]], [None, "human", "Ana"]))
        job(ex("deadline", "logo", "M2", 0.4), ex("budget", "até 500", "M2"), ago=30)
        self.assertEqual({k: v for k, v in run().items() if v}, {"consumed": 1}, "recusada não volta; apagado por pessoa fica apagado")
        self.assertEqual([x["value"] for x in queue() if x["field"] == "budget"], [None], "o campo apagado continua na planilha, com quem apagou")

    def test_decision_needs_person_client_and_open_opportunity(self):
        job(ex("budget", "até 500"))
        run()
        self.assertEqual(decide("budget", "correct", "1", by=" "), [])
        self.assertEqual(decide("budget", "correct", " "), [])
        self.assertEqual(decide("budget", "accept"), [], "sem sugestão")
        self.assertEqual(decide("budget", "correct", "1", ws=OTHER), [] if fields(OTHER) == {} and sql(f"SELECT count(*) FROM opportunities WHERE workspace_id = '{OTHER}' AND id = (SELECT id FROM opportunities WHERE workspace_id = '{WS}')") == "0" else None)
        item = queue()[0]
        sql(f"UPDATE opportunities SET status = 'won', closed_by = 'Ana', closed_at = now() WHERE workspace_id = '{WS}'")
        d = [{"id": item["id"], "opportunity_id": item["opportunity_id"], "field": "budget", "decision": "correct", "value": "1", "by": "Ana"}]
        self.assertEqual(json.loads(call(VEND / "crm-decide.sql", "workspace_id applied changes closed", WS, d)[0]["applied"]), [])
        self.assertEqual((fields()["budget"][0], queue()), ("até 500", []), "fechada: registro guardado, fora da planilha")

    def test_newest_analysis_wins_and_older_leave_the_queue(self):
        job(ex("budget", "até 500"), ago=60)
        job(ex("budget", "até 800", "M2"), ago=30)
        self.assertEqual(len(pending()), 1)
        self.assertEqual((run()["consumed"], fields()["budget"][0], len(pending())), (2, "até 800", 0))

    def test_without_open_opportunity_nothing_is_written(self):
        job(ex("budget", "até 500"), chat="C2")
        self.assertEqual({k: v for k, v in run().items() if v}, {"consumed": 1})
        sql(f"UPDATE opportunities SET status = 'won', closed_by = 'Ana', closed_at = now() - interval '10 minutes' WHERE workspace_id = '{WS}';"
            f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at) VALUES ('{WS}', 'C1', 50, 'avaliando', 2, now())")
        job(ex("budget", "até 500"), ago=30)
        self.assertEqual({k: v for k, v in run().items() if v}, {"consumed": 1}, "análise de antes do fechamento não entra na oportunidade nova")

    def test_clients_do_not_mix(self):
        j = job(ex("budget", "até 500"))
        payload = plan(pending()[0])
        self.assertEqual(apply_plan(j, payload, OTHER)["consumed"], 0)
        self.assertEqual((pending(OTHER), run()["written"], fields(OTHER), queue(OTHER)), ([], 1, {}, []))

    def test_two_executions_at_once(self):
        j = job(ex("budget", "até 500"), ex("need", "x", confidence=0.5))
        payload = plan(pending()[0])
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            got = list(pool.map(lambda _: apply_plan(j, payload), range(4)))
        self.assertEqual([sum(g[k] for g in got) for k in ("consumed", "written", "changes", "suggested")], [1, 1, 1, 1])

    def test_queue_shows_only_hot_open_and_filled(self):
        job(ex("budget", "até 500"), ex("need", "x", confidence=0.5))
        run()
        shown = queue()
        self.assertEqual([(x["field"], x["value"], (x["suggestion"] or {}).get("value")) for x in shown], [("need", None, "x"), ("budget", "até 500", None)])
        self.assertEqual(shown[0]["contact"], {"name": "Maria Teste", "tail": "1234", "channels": ["Z_API"]})
        sql("UPDATE opportunities SET hot_at = NULL")
        self.assertEqual(queue(), [], "abaixo da nota de corte: só no banco")

    def test_schedule_only_with_open_opportunity(self):
        path = CORE / "analysis-schedule.sql"
        schedule = lambda: call(path, "created rescheduled interactions opportunities")[0]["opportunities"]
        self.assertEqual((schedule(), schedule()), ("2", "0"), "uma por cliente com oportunidade; repetir não duplica")
        self.assertEqual(sql(f"SELECT job_type || ':' || subject_id || ':' || (due_at <= now()) FROM analysis_jobs WHERE workspace_id = '{WS}'"), "crm_extract:C1:true")
        sql("UPDATE analysis_jobs SET status = 'done', finished_at = now()")
        self.assertEqual(schedule(), "0", "nada novo do cliente")
        sql(f"UPDATE opportunities SET last_customer_message_at = now() WHERE workspace_id = '{WS}'; UPDATE opportunities SET last_customer_message_at = now(), status = 'lost', closed_by = 'Ana', closed_at = now() WHERE workspace_id = '{OTHER}'")
        self.assertEqual(schedule(), "1", "mensagem nova que o radar já analisou; fechada não agenda")
        sql("UPDATE tenant_configs SET config = jsonb_set(config, '{analysis,tasks,crm_extract,enabled}', 'false'); TRUNCATE analysis_jobs CASCADE")
        self.assertEqual(schedule(), "0", "tarefa desligada")

    def test_subject_brings_record_and_products(self):
        job(ex("budget", "até 500"), ex("need", "x", confidence=0.5))
        run()
        read = lambda task, ws=WS: call(CORE / "analysis-subjects.sql", "job_id a b c d e f messages rules record", [{"job_id": 1, "workspace_id": ws, "job_type": task, "subject_type": "chat", "subject_id": "C1"}], "200")[0]
        got = read("crm_extract")
        self.assertEqual((json.loads(got["record"]), json.loads(got["rules"])), ({"budget": "até 500"}, {"products": ["Agente Pro"], "hot_score": 70, "min_confidence": 0.8}), "sugestão não entra no registro")
        self.assertEqual((read("intent")["record"], read("crm_extract", OTHER)["record"]), (None, None))

    def test_database_rules(self):
        oid = queue()[0]["opportunity_id"] if queue() else sql(f"SELECT id FROM opportunities WHERE workspace_id = '{WS}'")
        for bad in (f"INSERT INTO commercial_fields (workspace_id, opportunity_id, field, value, source, updated_by) VALUES ('{WS}', {oid}, 'budget', '500', 'ai', 'ai')",
                    f"INSERT INTO commercial_fields (workspace_id, opportunity_id, field, value, source, updated_by) VALUES ('{WS}', {oid}, 'cpf', '500', 'human', 'Ana')",
                    f"INSERT INTO commercial_suggestions (workspace_id, opportunity_id, field, value, confidence, evidence_message_id, evidence_quote, analyst_run_id, status) VALUES ('{WS}', {oid}, 'budget', '1', 1, 'M1', 'x', 1, 'accepted')"):
            with self.assertRaises(PgError):
                sql(bad)
        job(ex("budget", "até 500"), ex("need", "x", confidence=0.5))
        run()
        sql(f"DELETE FROM chats WHERE workspace_id = '{WS}' AND chat_id = 'C1'")
        self.assertEqual(sql("SELECT (SELECT count(*) FROM commercial_fields) + (SELECT count(*) FROM commercial_field_changes) + (SELECT count(*) FROM commercial_suggestions)"), "0", "excluir a conversa leva o registro")

    def test_queue_limit_with_volume(self):
        sql(f"INSERT INTO chats (workspace_id, chat_id, chat_type) SELECT '{WS}', 'V' || g, 'Z_API' FROM generate_series(1, 5000) g;"
            f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at, hot_at) SELECT '{WS}', 'V' || g, 80, 'pronto', g, now() - g * interval '1 second', now() FROM generate_series(1, 5000) g;"
            f"INSERT INTO commercial_fields (workspace_id, opportunity_id, field, value, source, updated_by) SELECT workspace_id, id, k, 'v', 'human', 'Ana' FROM opportunities, unnest(ARRAY['product','need','budget','deadline','objections','commitments']) k WHERE workspace_id = '{WS}'; ANALYZE;")
        self.assertEqual(len(queue()), 480)


if __name__ == "__main__":
    unittest.main(verbosity=2)
