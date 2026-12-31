"""Testes do alerta de churn (migração 0017, churn-*.sql, analysis-schedule.sql, analysis-subjects.sql) com a lógica real de
src/churn.js (D-080).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_churn_<pid>. Dados fictícios.
As consultas e o código são os mesmos embutidos em GPTM | ESTRATEGICO | CHURN | AVALIACAO.
Uso: python -I tests/db/test_churn.py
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

TEST_DB = f"gptm_intel_test_churn_{os.getpid()}"  # permite rodar em partes ao mesmo tempo
WS, OTHER = "WSCHU1", "WSCHU2"
CORE, EST, ATE = (REPO / "workflows" / m / "sql" for m in ("core", "estrategico", "atendente"))
JS = ("const C=require('./workflows/estrategico/src/churn.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>"
      "console.log(JSON.stringify(C.churnRisks(JSON.parse(t),Date.now()))))")
CONFIG = {"shadow_mode": True, "analysis": {"tasks": {"churn": {"trigger": "conversation_idle", "idle_minutes": 60, "prompt_version": "v1"}}, "excluded_chat_types": ["API"], "excluded_context_prefixes": ["gptm-lab-"]},
          "alerts": {}, "sheets": {"spreadsheet_id": "ficticia"}, "crm": {}, "rules": {}}
NOON = "((now() AT TIME ZONE 'America/Sao_Paulo')::date - {d}) + time '12:00'"  # meio-dia de d dias atrás: não muda de dia conforme a hora do teste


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


def at(days) -> str:
    return f"(({NOON.format(d=days)}) AT TIME ZONE 'America/Sao_Paulo')"


def wrote(chat, *days, ws=WS, role="user") -> str:
    """Uma mensagem por dia (dias atrás), ao meio-dia."""
    return "INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES " + ", ".join(
        f"('{ws}', '{chat}-{role}-{d}', '{chat}', '{role}', 'TEXT', 'texto', {at(d)}, 'api')" for d in days) + ";"


def answer(*types, chat="C1", day=1, **k) -> dict:
    return {"relationship": "customer", "signals": [{"type": t, "confidence": 0.9, "evidence": [{"message_id": f"{chat}-user-{day}", "quote": f"trecho {t}"}]} for t in types],
            "mood_before": None, "reason": "Preço alto", "justification": "Acha caro.", **k}


def done(chat, output, covered=1, ws=WS) -> str:
    """Análise pronta, como o ANALISTA | EXECUTOR deixaria."""
    return (f"WITH r AS (INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
            f"VALUES ('{ws}', 'churn', 'v1', '{ws}', 'AN', gen_random_uuid()::text, 1, true, true, {lit(output)}::jsonb) RETURNING id) "
            f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at) "
            f"SELECT '{ws}', 'churn', 'chat', '{chat}', {at(covered)}, now(), 'done', id, clock_timestamp() FROM r;")


def unsolved(iid, chat="C1", days=2, status="open", ws=WS) -> str:
    who = ("NULL", "NULL") if status == "open" else ("'Ana'", "now()")
    return (f"INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at, resolved_at) VALUES ('{ws}', '{iid}', '{chat}', 'AG', 'RESOLVED', {at(days)}, {at(days)});"
            f"INSERT INTO cases (workspace_id, case_type, subject_type, subject_id, chat_id, status, decided_by, decided_at, severity, signals, topic, justification, analyst_run_id) "
            f"VALUES ('{ws}', 'unresolved', 'interaction', '{iid}', '{chat}', '{status}', {who[0]}, {who[1]}, 'high', '{{unanswered}}', 'Agente parado', 'Parou.', 1);")


def complaint(chat, *days, ws=WS, category="Suporte") -> str:
    return (f"INSERT INTO voc_categories (workspace_id, name, name_key) VALUES ('{ws}', '{category}', '{category.lower()}') ON CONFLICT DO NOTHING;"
            + "".join(f"INSERT INTO voc_items (workspace_id, chat_id, message_id, category_id, kind, summary, evidence_quote, confidence, said_at, analyst_run_id) "
                      f"SELECT '{ws}', '{chat}', '{chat}-voc-{d}', category_id, 'complaint', 'resumo', 'reclamou ha {d}', 0.9, {at(d)}, 1 FROM voc_categories WHERE workspace_id = '{ws}' AND name = '{category}';" for d in days))


def facts(ws=WS) -> list[dict]:
    rows = call(EST / "churn-people.sql", "workspace_id rules people", ws)
    for r in rows:
        r.update(rules=None if r["rules"] == "~" else json.loads(r["rules"]), people=json.loads(r["people"]))
    return rows


def people(ws=WS) -> list[dict]:
    return facts(ws)[0]["people"]


def risks(ws=WS) -> list[dict]:
    return json.loads(subprocess.run(["node", "-e", JS], input=json.dumps(facts(ws)[0], ensure_ascii=False), capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True).stdout)


def apply(items, ws=WS) -> dict:
    return {k: int(v) for k, v in call(EST / "churn-apply.sql", "opened updated raised expired changes", ws, items)[0].items()}


def run_all(ws=WS) -> dict:
    """O caminho do workflow: fatos → regra → banco."""
    return apply(risks(ws), ws)


def item(chat="C1", severity="high", signals=("leaving",), hours=1, **k) -> dict:
    return {"chat_id": chat, "severity": severity, "signals": list(signals), "topic": "Preço alto", "justification": "Acha caro.", "evidence": [{"message_id": "m", "quote": "caro"}], "run_id": None,
            "signal_at": sql(f"SELECT to_char((now() - interval '{hours} hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')"), **k}


def decide(*items, ws=WS) -> list[str]:
    row = call(EST / "churn-decide.sql", "workspace_id applied changes", ws, [{"id": i, "decision": d, "by": b} for i, d, b in items])[0]
    applied = json.loads(row["applied"])
    assert int(row["changes"]) == len(applied)
    return applied


def queue(ws=WS) -> list[dict]:
    return json.loads(call(EST / "churn-queue.sql", "workspace_id has_sheet cases", ws)[0]["cases"])


def cases(ws=WS) -> str:
    return sql(f"SELECT string_agg(concat_ws(':', chat_id, status, severity, array_to_string(signals, '+')), ' ' ORDER BY chat_id, id) FROM cases WHERE case_type = 'churn' AND workspace_id = '{ws}'")


class ChurnTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        """C1 e C2 são contatos diferentes; C3 não tem contato; C4 é de um agente que o projeto não analisa."""
        sql("TRUNCATE cases, voc_items, voc_categories, analyst_runs, analysis_jobs, messages, interactions, identity_links, chats, contacts, agents, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}'); INSERT INTO agents (workspace_id, agent_id, name, role) VALUES ('{w}', 'AG', 'Suporte', 'analyzed'), ('{w}', 'AN', 'Analista', 'analyst');"
                      f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, {lit(CONFIG)}, 'teste');"
                      f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{w}', 'K1', 'Maria Teste', '+5511900001234'), ('{w}', 'K2', 'Maria Teste', NULL);"
                      f"INSERT INTO chats (workspace_id, chat_id, context_id, contact_id, chat_type, agent_id) VALUES ('{w}', 'C1', 'X1', 'K1', 'Z_API', 'AG'), ('{w}', 'C2', 'X2', 'K2', 'WIDGET', 'AG'), "
                      f"('{w}', 'C3', 'X3', NULL, NULL, 'AG'), ('{w}', 'C4', 'X4', NULL, 'Z_API', 'AN');" for w in (WS, OTHER)))

    def link(self):
        sql(f"INSERT INTO identity_links (workspace_id, contact_id, person_id, method, linked_by) SELECT '{WS}', k, p, 'exact_phone', 'auto' FROM gen_random_uuid() p, unnest(ARRAY['K1', 'K2']) k")

    def test_facts_from_other_automations(self):
        """Casos da 4, reclamações da 7 em dias diferentes e a análise da conversa, tudo da mesma pessoa."""
        sql(wrote("C1", 1, 5) + wrote("C1", 1, role="assistant") + done("C1", answer("billing")) + unsolved("I1") + unsolved("I2", days=4) + complaint("C2", 2, 3))
        self.assertEqual([(len(p["runs"]), p["cases"] and p["cases"]["total"], p["complaints"] and p["complaints"]["days"]) for p in people()], [(1, 2, None), (0, None, 2)], "ainda são dois contatos")
        self.link()
        (p,) = people()
        self.assertEqual((p["cases"]["total"], p["complaints"]["days"], [i["quote"] for i in p["complaints"]["items"]], p["contact"], p["decided_at"]), (2, 2, ["reclamou ha 2", "reclamou ha 3"], None, None))
        r = p["runs"][0]
        self.assertEqual((list(r["messages"]), r["earlier_day"], r["output"]["reason"]), (["C1-user-1"], True, "Preço alto"))
        (x,) = risks()
        self.assertEqual((x["severity"], x["signals"], x["chat_id"]), ("high", ["open_cases", "billing", "repeated_complaints"], "C1"))

    def test_what_does_not_count(self):
        sql(unsolved("I1", days=31) + unsolved("I2", status="resolved") + unsolved("I3", status="false_positive") + complaint("C1", 2) + complaint("C1", 31) + complaint("C3", 4, 5, category="Recusada")
            + "UPDATE voc_categories SET status = 'rejected', decided_by = 'Ana', decided_at = now() WHERE name = 'Recusada';"
            + wrote("C2", 1) + done("C2", answer(chat="C2")) + wrote("C4", 1) + done("C4", answer("leaving", chat="C4")) + unsolved("I4", "C4"))
        self.assertEqual(people(), [], "velho, resolvido, falso, um dia só, assunto recusado, sem sinal e agente não analisado")
        sql(unsolved("I5", status="in_progress"))
        self.assertEqual(people()[0]["cases"]["total"], 1, "em tratamento continua pendente")
        # Duas reclamações no mesmo dia são um dia só.
        sql(f"UPDATE voc_items SET said_at = {at(2)} + interval '1 hour', chat_id = 'C1' WHERE message_id = 'C1-voc-31'")
        self.assertIsNone(people()[0]["complaints"])
        for change in ("is_synthetic = true", "chat_type = 'API'", "context_id = 'gptm-lab-1'"):
            sql(f"UPDATE chats SET is_synthetic = false, chat_type = 'Z_API', context_id = 'X1' WHERE workspace_id = '{WS}' AND chat_id = 'C1'; UPDATE chats SET {change} WHERE workspace_id = '{WS}' AND chat_id = 'C1'")
            self.assertEqual(people(), [], change)

    def test_newest_analysis_replaces_the_older(self):
        sql(wrote("C1", 1, 6) + done("C1", answer("leaving", day=6), covered=6))
        self.assertEqual(risks()[0]["signals"], ["leaving"])
        sql(done("C1", answer(), covered=1))
        self.assertEqual(risks(), [], "o cliente desistiu de sair")
        sql("UPDATE analyst_runs SET output = NULL")
        self.assertEqual(risks(), [], "resposta expurgada")
        # Um dia só de conversa: não há humor anterior com que comparar.
        sql(wrote("C2", 1) + done("C2", answer("upset", chat="C2")))
        self.assertEqual([r["earlier_day"] for p in people() for r in p["runs"]], [False])

    def test_contact_drop(self):
        """Quem escrevia toda semana e parou, sem confundir com quem só teve um problema nem com um feriado."""
        routine = (15, 18, 22, 26, 30, 34, 40, 45, 50, 55, 60, 65)
        steady = (1, 3, 5, 8, 10, 12) + routine
        sql(wrote("C1", *routine) + wrote("C2", *steady) + wrote("C3", *steady))
        (p,) = people()
        self.assertEqual({k: p["contact"][k] for k in ("recent", "before", "chat_id")}, {"recent": 0, "before": 12, "chat_id": "C1"})
        sql(wrote("C1", 2))
        self.assertEqual(people(), [], "1 dia em 12: ainda acima de 1/4 da quinzena típica")
        sql("DELETE FROM messages WHERE message_id = 'C1-user-2'; " + wrote("C1", 2, role="assistant"))
        self.assertEqual(len(people()), 1, "mensagem da empresa não é contato do cliente")
        self.link()
        self.assertEqual(people(), [], "continua escrevendo pelo outro canal")
        sql("DELETE FROM identity_links; DELETE FROM messages WHERE chat_id = 'C1'; " + wrote("C1", *range(15, 27)))
        self.assertEqual(people(), [], "12 dias seguidos por um problema não são rotina")
        sql("DELETE FROM messages WHERE chat_id = 'C1'; " + wrote("C1", *routine) + "DELETE FROM messages WHERE chat_id IN ('C2', 'C3') AND sent_at > now() - interval '14 days'")
        self.assertEqual(people(), [], "todos pararam: feriado ou sincronização parada")

    def test_contact_drop_is_forgotten(self):
        sql(wrote("C1", *range(31, 70, 3)) + wrote("C2", *range(1, 70, 3)) + wrote("C3", *range(1, 70, 3)))
        self.assertEqual(people(), [], "silêncio de mais de 30 dias já não é alerta antecipado")
        sql(wrote("C1", 20))
        self.assertEqual(len(people()), 1)

    def test_task_off_and_clients_do_not_mix(self):
        sql(wrote("C1", 1) + done("C1", answer("leaving")) + wrote("C1", 1, ws=OTHER) + unsolved("I1", ws=OTHER))
        self.assertEqual([(r["workspace_id"], len(r["people"])) for r in facts("")], [(WS, 1), (OTHER, 1)])
        self.assertEqual((run_all()["opened"], cases(OTHER)), (1, ""))
        self.assertEqual(risks(OTHER), [], "um caso pendente é risco baixo")
        for patch in ('{"analysis": {"tasks": {}}}', '{"analysis": {"tasks": {"churn": {"trigger": "conversation_idle", "enabled": false}}}}'):
            sql(f"UPDATE tenant_configs SET config = config || '{patch}' WHERE workspace_id = '{WS}'")
            self.assertEqual(facts(WS), [], patch)

    def test_opens_updates_and_only_goes_up(self):
        sql(wrote("C1", 1, 2) + done("C1", answer("thinking", day=2), covered=2))
        self.assertEqual(run_all(), {"opened": 1, "updated": 0, "raised": 0, "expired": 0, "changes": 1})
        self.assertEqual(run_all(), {"opened": 0, "updated": 0, "raised": 0, "expired": 0, "changes": 0}, "repetir não muda nada")
        sql(unsolved("I1"))
        self.assertEqual(run_all(), {"opened": 0, "updated": 1, "raised": 1, "expired": 0, "changes": 1})
        self.assertEqual(cases(), "C1:open:high:thinking+open_case")
        sql("UPDATE cases SET status = 'resolved', decided_by = 'Ana', decided_at = now() WHERE subject_id = 'I1'")
        self.assertEqual((run_all()["updated"], cases()), (0, "C1:open:high:thinking+open_case"), "o risco não desce sozinho")
        self.assertEqual(sql("SELECT string_agg(concat_ws(':', h.status, h.severity, h.changed_by), ' ' ORDER BY h.id) FROM case_changes h JOIN cases c ON c.id = h.case_id WHERE c.case_type = 'churn'"), "open:medium:ai open:high:ai")

    def test_one_case_per_person(self):
        self.link()
        self.assertEqual(apply([item("C1", "medium", ["thinking"], 5), item("C2")])["opened"], 1)
        self.assertEqual(cases(), "C2:open:high:leaving", "fica o mais grave")
        self.assertEqual((apply([item("C1", signals=["leaving", "billing"])]), cases()), ({"opened": 0, "updated": 1, "raised": 0, "expired": 0, "changes": 0}, "C2:open:high:leaving+billing"))

    def test_after_a_decision(self):
        sql(wrote("C1", 0, 1) + done("C1", answer("leaving")))
        run_all()
        (c,) = queue()
        self.assertEqual(decide((c["case_id"], "in_progress", "Ana")), [str(c["case_id"])])
        self.assertEqual([r["signals"] for r in risks()], [["leaving"]], "em contato não é decisão: os sinais continuam somando")
        self.assertEqual(decide((c["case_id"], "resolved", "Ana")), [str(c["case_id"])])
        self.assertEqual((risks(), run_all()["opened"]), ([], 0), "os sinais de antes não reabrem")
        self.assertEqual(apply([item(hours=2)])["opened"], 0, "decidido enquanto a avaliação rodava")
        sql("UPDATE cases SET decided_at = now() - interval '3 days'")
        self.assertEqual(run_all()["opened"], 1, "sinal novo depois da decisão")
        self.assertEqual(cases(), "C1:resolved:high:leaving C1:open:high:leaving")
        # Só volta o que não tem outro ativo da mesma pessoa.
        ids = [x["case_id"] for x in queue()]
        self.assertEqual(decide((ids[0], "open", "Ana")), [])
        self.assertEqual(decide((ids[1], "false_positive", "Ana")), [str(ids[1])])
        self.assertEqual(decide((ids[0], "open", "Ana"), (ids[1], "in_progress", "Ana")), [str(ids[0])], "os dois juntos: só o primeiro")

    def test_people_decide(self):
        apply([item("C1"), item("C2"), item("C3", "medium", ["thinking"])])
        apply([item("C1")], OTHER)
        a, b, c = sql(f"SELECT string_agg(id::text, ' ' ORDER BY chat_id) FROM cases WHERE workspace_id = '{WS}'").split()
        other = sql(f"SELECT id FROM cases WHERE workspace_id = '{OTHER}'")
        sql(unsolved("I1"))
        unresolved = sql("SELECT id FROM cases WHERE case_type = 'unresolved'")
        self.assertEqual(decide((a, "in_progress", "Ana"), (b, "lost", "Bia"), (c, "expired", "Ana"), (other, "lost", "Ana"), (unresolved, "resolved", "Ana")), sorted([a, b], key=int))
        self.assertEqual(decide((a, "in_progress", "Ana"), (b, "resolved", " ")), [], "repetir ou não dizer quem: nada")
        self.assertEqual(sql(f"SELECT string_agg(status || ':' || severity || ':' || changed_by, ' ' ORDER BY id) FROM case_changes WHERE case_id = {a}"), "open:high:ai in_progress:high:Ana")
        self.assertEqual(sql(f"SELECT string_agg(status, ' ' ORDER BY id) FROM cases WHERE id IN ({other}, {unresolved})"), "open open")

    def test_expires_without_new_signal(self):
        apply([item("C1", "medium", ["thinking"]), item("C2"), item("C3", "medium", ["thinking"])])
        old = lambda chat, days: sql(f"UPDATE cases SET last_signal_at = now() - interval '{days} days' WHERE chat_id = '{chat}'")  # noqa: E731
        old("C1", 31), old("C2", 31), old("C3", 31)
        sql("UPDATE cases SET status = 'in_progress', decided_by = 'Ana', decided_at = now() - interval '31 days' WHERE chat_id = 'C3'")
        self.assertEqual(apply([])["expired"], 1)
        self.assertEqual(cases(), "C1:expired:medium:thinking C2:open:high:leaving C3:in_progress:medium:thinking")
        self.assertEqual(sorted(c["status"] for c in queue()), ["in_progress", "open"], "o vencido sai da planilha")
        self.assertEqual(sql("SELECT status || ':' || changed_by FROM case_changes ORDER BY id DESC LIMIT 1"), "expired:auto")
        old("C2", 91)
        self.assertEqual(apply([item("C2")])["expired"], 0, "com sinal novo, não vence")
        old("C2", 91)
        self.assertEqual((apply([item("C2", "medium", ["competitor"])])["expired"], cases().split()[1]), (0, "C2:open:high:leaving"), "sinal novo mais fraco: não vence nem baixa o risco")
        self.assertEqual(apply([])["expired"], 1, "ninguém tratou em 90 dias")
        # Reaberto por uma pessoa: o prazo conta da decisão.
        i = sql("SELECT id FROM cases WHERE chat_id = 'C1'")
        self.assertEqual((decide((i, "open", "Ana")), apply([])["expired"]), ([i], 0))

    def test_concurrent_apply(self):
        """A primeira grava e segura a transação aberta; a segunda começa antes do fim dela e não pode falhar nem abrir outro caso."""
        payload = [item("C1")]
        text = (EST / "churn-apply.sql").read_text(encoding="utf-8").strip().rstrip(";")
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            first = pool.submit(sql, f"PREPARE s AS {text};\nBEGIN;\nEXECUTE s({lit(WS)}, {lit(payload)});\nSELECT pg_sleep(6);\nCOMMIT;")
            for _ in range(50):  # espera a primeira chegar ao pg_sleep, com a linha gravada e ainda não confirmada
                if sql("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND query LIKE 'SELECT pg_sleep%'") == "1":
                    break
            else:
                self.fail("a primeira gravação não começou")
            second = apply(payload)
            self.assertEqual(first.result().split("|")[0], "1")
        self.assertEqual(second["opened"], 0)
        self.assertEqual(cases(), "C1:open:high:leaving")
        self.assertEqual(sql("SELECT count(*) FROM case_changes"), "1")

    def test_queue_and_alert_mark(self):
        apply([item("C1"), item("C2"), item("C3", "medium", ["thinking"])])
        sql("UPDATE cases SET status = 'lost', decided_by = 'Ana', decided_at = now() - interval '31 days' WHERE chat_id = 'C2'")
        q = sorted(queue(), key=lambda c: c["severity"])
        self.assertEqual([(c["contact"], c["severity"], c["agent_name"]) for c in q], [({"name": "Maria Teste", "tail": "1234", "channels": ["Z_API"]}, "high", "Suporte"), ({"name": None, "tail": None, "channels": []}, "medium", "Suporte")])
        mark = [{"workspace_id": WS, "case_id": str(q[0]["case_id"])}]
        self.assertEqual([call(ATE / "unresolved-alerted.sql", "marked", mark)[0]["marked"] for _ in range(2)], ["1", "0"])
        self.assertEqual(json.loads(call(ATE / "unresolved-queue.sql", "w s c", WS)[0]["c"]), [], "a aba da automação 4 não mostra churn")

    def test_schedule_and_window(self):
        """A tarefa tem o próprio tempo de espera, e a IA lê os 30 dias da conversa."""
        sql(f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES ('{WS}', 'M1', 'C1', 'user', 'TEXT', 'oi', now() - interval '20 minutes', 'api');")
        self.assertEqual(call(CORE / "analysis-schedule.sql", "a b c d")[0]["a"], "1")
        self.assertEqual(sql("SELECT job_type || ':' || round(extract(epoch FROM due_at - covered_until) / 60) FROM analysis_jobs"), "churn:60")
        for idle, minutes in ((0, 1), (5000, 1440)):
            sql(f"DELETE FROM analysis_jobs; UPDATE tenant_configs SET config = jsonb_set(config, '{{analysis,tasks,churn,idle_minutes}}', '{idle}')")
            call(CORE / "analysis-schedule.sql", "a b c d")
            self.assertEqual(sql("SELECT round(extract(epoch FROM due_at - covered_until) / 60) FROM analysis_jobs"), str(minutes))
        sql("UPDATE tenant_configs SET config = config #- '{analysis,tasks,churn,idle_minutes}'; DELETE FROM analysis_jobs")
        call(CORE / "analysis-schedule.sql", "a b c d")
        self.assertEqual(sql("SELECT round(extract(epoch FROM due_at - covered_until) / 60) FROM analysis_jobs"), "15", "sem o próprio, vale o do cliente")
        sql(wrote("C1", 3, 29, 31) + done("C1", answer(), covered=3))
        job = [{"job_id": 1, "workspace_id": WS, "job_type": "churn", "subject_type": "chat", "subject_id": "C1"}]
        got = json.loads(call(CORE / "analysis-subjects.sql", "job a b c d e f messages rules record", job, "200")[0]["messages"])
        self.assertEqual([m["id"] for m in got], ["C1-user-29", "C1-user-3", "M1"], "inclusive o que uma análise anterior já leu")

    def test_constraints_and_retention(self):
        base = "INSERT INTO cases (workspace_id, case_type, chat_id, severity, signals, topic, justification, last_signal_at{}) VALUES ('" + WS + "', 'churn', 'C1', {}, {}, 't', 'j', {}{})"
        for extra, severity, signals, last, values in (("", "'high'", "'{unanswered}'", "now()", ""), ("", "'low'", "'{billing}'", "now()", ""), ("", "'high'", "'{leaving}'", "NULL", ""),
                                                       (", status", "'high'", "'{leaving}'", "now()", ", 'lost'"), (", subject_type, subject_id", "'high'", "'{leaving}'", "now()", ", 'interaction', 'I1'")):
            with self.assertRaises(PgError, msg=(extra, severity, signals, last)):
                sql(base.format(extra, severity, signals, last, values))
        with self.assertRaises(PgError):
            sql(unsolved("I1") + "UPDATE cases SET status = 'lost', decided_by = 'Ana', decided_at = now()")
        apply([item("C1")])
        with self.assertRaises(PgError, msg="um ativo por conversa"):
            sql(base.format("", "'high'", "'{leaving}'", "now()", ""))
        sql(f"UPDATE chats SET chat_id = 'anon-1' WHERE workspace_id = '{WS}' AND chat_id = 'C1'")
        self.assertEqual(cases(), "anon-1:open:high:leaving", "a troca do identificador chega ao caso")
        self.assertEqual(sql("SELECT count(*) FROM cases WHERE to_jsonb(cases)::text LIKE '%C1%'"), "0", "o identificador antigo não sobra em nenhuma coluna")
        sql("UPDATE cases SET created_at = now() - interval '13 months' WHERE case_type = 'churn'")
        text = (CORE / "retention-purge.sql").read_text(encoding="utf-8").strip().rstrip(";")
        sql(f"PREPARE s AS {text};\nEXECUTE s(12, '', 100);")
        self.assertEqual(sql("SELECT concat_ws(':', topic, justification, evidence::text, severity, purged_at IS NOT NULL) FROM cases WHERE case_type = 'churn'"), "[]:high:t")
        self.assertEqual(queue(), [], "caso expurgado sai da planilha")
        apply([item("anon-1", signals=["leaving", "billing"])])
        self.assertEqual(sql("SELECT purged_at IS NULL AND topic IS NOT NULL FROM cases WHERE case_type = 'churn'"), "t", "com texto novo, volta a contar o prazo")

    def test_volume(self):
        sql(f"INSERT INTO contacts (workspace_id, contact_id) SELECT '{WS}', 'V' || g FROM generate_series(1, 4000) g;"
            f"INSERT INTO chats (workspace_id, chat_id, contact_id, agent_id) SELECT '{WS}', 'V' || g, 'V' || g, 'AG' FROM generate_series(1, 4000) g;"
            f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) SELECT '{WS}', g || '-' || k, 'V' || g, CASE WHEN k % 2 = 0 THEN 'user' ELSE 'assistant' END, 'TEXT', 'oi', now() - (k * 40 + g % 40) * interval '1 hour', 'api' FROM generate_series(1, 4000) g, generate_series(0, 39) k;"
            f"INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) SELECT '{WS}', 'churn', 'v1', '{WS}', 'AN', g || '-' || k, 1, true, true, jsonb_set({lit(answer('thinking', 'billing'))}::jsonb, '{{signals,0,evidence,0,message_id}}', to_jsonb(g || '-0')) FROM generate_series(1, 4000) g, generate_series(0, 4) k;"
            f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at) SELECT '{WS}', 'churn', 'chat', 'V' || split_part(context_id, '-', 1), now() - split_part(context_id, '-', 2)::int * interval '3 days', now(), 'done', id, now() FROM analyst_runs;"
            f"INSERT INTO cases (workspace_id, case_type, chat_id, severity, signals, topic, justification, last_signal_at) SELECT '{WS}', 'churn', 'V' || g, 'high', '{{leaving}}', 't', 'j', now() FROM generate_series(1, 1000) g; ANALYZE;")
        first = item("V1", signals=["leaving", "billing"])
        payload = [{**first, "chat_id": f"V{g}"} for g in range(501, 1501)]
        for path, params in ((EST / "churn-people.sql", [""]), (EST / "churn-apply.sql", [WS, payload]), (EST / "churn-queue.sql", [""])):
            ms = float(sql(f"\\o /dev/null\n\\timing on\nPREPARE s AS {path.read_text(encoding='utf-8').strip().rstrip(';')};\nEXECUTE s({', '.join(lit(p) for p in params)});").split("Time:")[-1].split()[0].replace(",", "."))
            print(f"  {path.name} com 4.000 conversas e 160 mil mensagens: {ms:.0f} ms", file=sys.stderr)
            self.assertLess(ms, 8000, path.name)

    def test_z_down_and_up(self):
        """Por último: desfaz a 0017 e as que vieram depois, e refaz."""
        apply([item("C1")])
        sql(unsolved("I1"))
        steps = sql("SELECT count(*) FROM schema_migrations WHERE version >= '0017'")
        migrate = lambda *a: subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), *a, "--db", TEST_DB], check=True, capture_output=True)  # noqa: E731
        migrate("down", "--steps", steps)
        self.assertEqual(sql("SELECT string_agg(case_type || ':' || subject_id, ' ') FROM cases"), "unresolved:I1", "os casos da automação 4 ficam")
        with self.assertRaises(PgError):
            sql("UPDATE cases SET subject_id = NULL")
        migrate("up")
        self.assertEqual(apply([item("C1")])["opened"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
