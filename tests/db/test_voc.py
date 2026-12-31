"""Testes da voz do cliente (migração 0016, voc-*.sql, analysis-schedule.sql, analysis-subjects.sql) com a lógica real de
src/voc.js (D-079).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_voc_<pid>. Dados fictícios.
As consultas e o código são os mesmos embutidos em GPTM | ESTRATEGICO | VOC | CLASSIFICACAO e | RELATORIO.
Uso: python -I tests/db/test_voc.py
"""
from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import PgError, psql  # noqa: E402

TEST_DB = f"gptm_intel_test_voc_{os.getpid()}"
WS, OTHER = "WSVOC1", "WSVOC2"
CORE, EST = REPO / "workflows" / "core" / "sql", REPO / "workflows" / "estrategico" / "sql"
JS = ("const V=require('./workflows/estrategico/src/voc.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{"
      "const [f,a]=JSON.parse(t);console.log(JSON.stringify(a.map(x=>V[f](x))))})")
TASK = {"trigger": "conversation_daily", "prompt_version": "v1"}
SP = "AT TIME ZONE 'America/Sao_Paulo'"


def config(task=TASK, **k) -> str:
    return json.dumps({"shadow_mode": True, "analysis": {"tasks": {"voc": task}}, "alerts": {}, "sheets": {"spreadsheet_id": "ficticia"}, "crm": {}, "rules": {}, **k})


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


def js(function: str, items: list) -> list:
    return json.loads(subprocess.run(["node", "-e", JS], input=json.dumps([function, items], ensure_ascii=False), capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True).stdout)


def msg(mid, at, chat="C1", role="user", ws=WS) -> str:
    return f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES ('{ws}', '{mid}', '{chat}', '{role}', 'TEXT', 'texto', {at}, 'api');"


def chat(cid, ws=WS, person=None) -> str:
    person = person or cid
    return (f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{ws}', 'CT-{person}', 'Pessoa {person}', '+5511900001234') ON CONFLICT DO NOTHING;"
            f"INSERT INTO chats (workspace_id, chat_id, contact_id, agent_id, chat_type, context_id) VALUES ('{ws}', '{cid}', 'CT-{person}', 'AG', 'Z_API', 'x{cid}');")


def said(mid, category="Conexão do WhatsApp", kind="complaint", **k) -> dict:
    return {"kind": kind, "category": category, "summary": f"Falou de {category}", "confidence": 0.9, "evidence": [{"message_id": mid, "quote": "trecho dito"}], **k}


def done(cid, covered, *items, ws=WS, output=True) -> str:
    """Análise pronta, como o ANALISTA | EXECUTOR deixaria."""
    return (f"WITH r AS (INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
            f"VALUES ('{ws}', 'voc', 'v1', '{ws}', 'AN', gen_random_uuid()::text, 1, true, true, {lit({'items': list(items)}) if output else 'NULL'}::jsonb) RETURNING id) "
            f"INSERT INTO analysis_jobs (workspace_id, job_type, subject_type, subject_id, covered_until, due_at, status, result_run_id, finished_at) "
            f"SELECT '{ws}', 'voc', 'chat', '{cid}', {covered}, now(), 'done', id, clock_timestamp() FROM r;")


def run_all(ws="") -> list[tuple]:
    """O caminho do workflow: análises novas → regra → banco. Devolve (aproveitadas, menções, sugestões) de cada uma."""
    rows = call(EST / "voc-jobs.sql", "job_id workspace_id output messages", ws, "100")
    items = js("vocItems", [{"output": None if r["output"] == "~" else r["output"], "messages": r["messages"]} for r in rows])
    query = (EST / "voc-apply.sql").read_text(encoding="utf-8").strip().rstrip(";")
    runs = "\n".join(f"EXECUTE s({lit(r['workspace_id'])}, {lit(r['job_id'])}, {lit(i)});" for r, i in zip(rows, items))
    out = sql(f"PREPARE s AS {query};\n{runs}\nDEALLOCATE s;") if rows else ""
    return [tuple(int(x) for x in line.split("|")) for line in out.splitlines() if line.count("|") == 2]


def queue(ws=WS) -> list[dict]:
    return json.loads(call(EST / "voc-queue.sql", "workspace_id has_sheet categories", ws)[0]["categories"])


def decide(*items, ws=WS) -> list[str]:
    return json.loads(call(EST / "voc-decide.sql", "workspace_id applied changes", ws, [{"name": "", "key": "", "target_id": None, "by": "Ana", **i} for i in items])[0]["applied"])


def cid(name, ws=WS) -> str:
    return sql(f"SELECT category_id FROM voc_categories WHERE workspace_id = '{ws}' AND name = '{name}'")


def states() -> str:
    return sql("SELECT string_agg(c.name || ':' || c.status || COALESCE('>' || d.name, ''), ' ' ORDER BY c.category_id) FROM voc_categories c LEFT JOIN voc_categories d ON d.workspace_id = c.workspace_id AND d.category_id = c.merged_into")


def schedule() -> dict:
    return {k: int(v) for k, v in call(CORE / "analysis-schedule.sql", "created rescheduled finished opened")[0].items()}


class VocTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE tenants, tenant_configs, agents, contacts, chats, messages, analysis_jobs, analyst_runs, voc_items, voc_categories, identity_links CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio'); INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, {lit(config())}, 'teste');"
                      f"INSERT INTO agents (workspace_id, agent_id, name, role) VALUES ('{w}', 'AG', 'Suporte', 'analyzed');" + chat("C1", w) for w in (WS, OTHER)))

    def set_config(self, **k):
        sql(f"UPDATE tenant_configs SET config = {lit(config(**k))} WHERE workspace_id = '{WS}'")

    # ---- agendamento e pedido ----
    def test_one_analysis_per_conversation_and_day(self):
        job = f"SELECT count(*), max(to_char(due_at {SP}, 'YYYY-MM-DD HH24:MI')), bool_and(covered_until = (SELECT max(sent_at) FROM messages WHERE role = 'user')) FROM analysis_jobs WHERE workspace_id = '{WS}'"
        day = sql(f"SELECT to_char((now() - interval '20 hours') {SP} + interval '1 day', 'YYYY-MM-DD') || ' 02:00'")
        sql(msg("M1", "now() - interval '20 hours'") + msg("E1", "now()", role="assistant"))
        self.assertEqual(schedule(), {"created": 1, "rescheduled": 0, "finished": 0, "opened": 0})
        self.assertEqual(sql(job), f"1|{day}|t", "02h00 do dia seguinte à mensagem")
        sql(msg("M2", "now() - interval '1 minute'"))
        self.assertEqual(schedule()["rescheduled"], 1)
        self.assertEqual(sql(job), f"1|{day}|t", "mensagem nova entra na mesma análise, sem adiar")
        self.assertEqual(schedule()["rescheduled"], 0)
        sql("UPDATE analysis_jobs SET status = 'done', result_run_id = NULL")
        self.assertEqual(schedule()["created"], 0, "nada novo, nada a gastar")
        sql(msg("M3", "now()"))
        self.assertEqual(schedule()["created"], 1)

    def test_who_is_scheduled(self):
        sql(chat("C2") + chat("C3") + chat("C4") + "UPDATE chats SET context_id = 'gptm-lab-1', is_synthetic = true WHERE chat_id = 'C2'; UPDATE chats SET agent_id = 'OUTRO' WHERE chat_id = 'C3';"
            + "".join(msg(f"M{c}", "now() - interval '1 hour'", c) for c in ("C2", "C3")) + msg("MC4", "now() - interval '60 hours'", "C4") + msg("E", "now()", role="assistant"))
        self.assertEqual(schedule()["created"], 0, "sintética, agente que não é analisado, mensagem antiga e só fala da empresa")
        self.set_config(task={**TASK, "max_message_age_hours": 2160})
        self.assertEqual(schedule()["created"], 1, "o histórico entra com o prazo próprio da tarefa")
        self.assertEqual(sql("SELECT subject_id || (due_at < now()) FROM analysis_jobs"), "C4true", "e roda logo")
        self.set_config(task={**TASK, "enabled": False})
        sql("DELETE FROM analysis_jobs")
        self.assertEqual(schedule()["created"], 0)

    def test_transcript_brings_context_and_known_categories(self):
        def ask():
            row = call(CORE / "analysis-subjects.sql", "job ws agent model prompt enabled allowed messages rules record", [{"job_id": 1, "workspace_id": WS, "job_type": "voc", "subject_type": "chat", "subject_id": "C1"}], "200")[0]
            return [m["id"] for m in json.loads(row["messages"])], json.loads(row["record"])
        sql("".join(msg(f"M{d}", f"now() - interval '{d} days'") for d in (9, 4, 2, 0)))
        self.assertEqual(ask(), (["M9", "M4", "M2", "M0"], {"categories": [], "suggested": []}))
        sql(done("C1", "(SELECT sent_at FROM messages WHERE message_id = 'M2')", said("M2"), said("M4", "Preço", "need"), said("M9", "Clima")))
        run_all()
        decide({"id": cid("Conexão do WhatsApp"), "decision": "approve"}, {"id": cid("Clima"), "decision": "reject"})
        self.assertEqual(ask(), (["M4", "M2", "M0"], {"categories": ["Conexão do WhatsApp"], "suggested": ["Preço"]}), "3 dias de contexto; recusada não volta à IA")
        sql(f"INSERT INTO voc_categories (workspace_id, name, name_key, status, decided_by, decided_at) SELECT '{WS}', 'Aprovada ' || g, 'aprovada ' || g, 'approved', 'Ana', now() FROM generate_series(1, 90) g;"
            f"INSERT INTO voc_categories (workspace_id, name, name_key) SELECT '{WS}', 'Sugerida ' || g, 'sugerida ' || g FROM generate_series(1, 90) g;")
        record = ask()[1]
        self.assertEqual((len(record["categories"]), len(record["suggested"])), (80, 30))
        self.assertIn("Preço", record["suggested"], "as mais citadas primeiro")

    # ---- menções ----
    def test_mentions_are_traceable_and_never_counted_twice(self):
        sql(msg("M1", "now() - interval '2 days'") + msg("E1", "now() - interval '2 days'", role="assistant") + done("C1", "now() - interval '1 day'", said("M1"), said("M1", "Preço dos planos", "need"), said("E1", "Suporte")))
        self.assertEqual(run_all(), [(1, 2, 2)], "duas categorias na mesma mensagem; fala da empresa não conta")
        self.assertEqual(sql("SELECT string_agg(chat_id || ' ' || message_id || ' ' || kind || ' ' || category_name || ' ' || category_status, ', ' ORDER BY id) FROM voc_mentions"),
                         "C1 M1 complaint Conexão do WhatsApp suggested, C1 M1 need Preço dos planos suggested")
        self.assertEqual(run_all(), [], "análise já aproveitada")
        sql(msg("M2", "now() - interval '1 hour'") + msg("M3", "now()") + done("C1", "now() - interval '1 minute'", said("M1"), said("M2", "conexao do WHATSAPP"), said("M3")))
        self.assertEqual(run_all(), [(1, 1, 0)], "M1 já foi contada, M3 chegou depois do período; o assunto é o mesmo escrito de outro jeito")
        self.assertEqual(sql("SELECT count(*) FROM voc_items i JOIN messages m ON m.workspace_id = i.workspace_id AND m.message_id = i.message_id AND m.sent_at = i.said_at"), "3")

    def test_concurrent_apply(self):
        sql(msg("M1", "now()") + done("C1", "now()", said("M1")))
        row = call(EST / "voc-jobs.sql", "job_id workspace_id output messages", WS, "100")[0]
        items = js("vocItems", [row])[0]
        got = [call(EST / "voc-apply.sql", "consumed items suggested", WS, row["job_id"], items)[0]["consumed"] for _ in range(2)]
        self.assertEqual(got, ["1", "0"], "duas execuções com a mesma lista: só a primeira aproveita")

    def test_empty_purged_and_low_confidence_answers_are_consumed(self):
        sql(msg("M1", "now()") + done("C1", "now()") + done("C1", "now()", output=False) + done("C1", "now()", said("M1", confidence=0.4)))
        self.assertEqual(run_all(), [(1, 0, 0)] * 3)
        self.assertEqual(sql("SELECT count(*) FROM voc_categories"), "0", "confiança baixa não cria sugestão")

    def test_clients_do_not_mix(self):
        for w in (WS, OTHER):
            sql(msg("M1", "now()", ws=w) + done("C1", "now()", said("M1"), ws=w))
        self.assertEqual(run_all(WS), [(1, 1, 1)])
        self.assertEqual(sql(f"SELECT count(*) FROM voc_categories WHERE workspace_id = '{OTHER}'"), "0")
        self.assertEqual(run_all(), [(1, 1, 1)])
        mine, other = cid("Conexão do WhatsApp"), cid("Conexão do WhatsApp", OTHER)
        self.assertEqual(decide({"id": other, "decision": "approve"}), [], "ID de outro cliente")
        self.assertEqual(decide({"id": other, "decision": "reject"}), [])
        self.assertEqual(decide({"id": other, "decision": "approve"}, ws=OTHER), [other])
        self.assertEqual(decide({"id": mine, "decision": "merge", "target_id": other}), [], "nem como destino")
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertEqual(call(EST / "voc-queue.sql", "w s c", WS), [])
        with self.assertRaises(PgError):
            sql(f"UPDATE voc_items SET category_id = {other} WHERE workspace_id = '{WS}'")

    # ---- categorias ----
    def suggest(self, *names):
        """Uma pessoa diferente fala de cada assunto; devolve os IDs."""
        for i, name in enumerate(names):
            c = f"S{i}-{sql('SELECT count(*) FROM chats')}"
            sql(chat(c) + msg(f"M{c}", "now()", c) + done(c, "now()", said(f"M{c}", name)))
        run_all()
        return [cid(name) for name in names]

    def test_suggestion_shows_up_with_two_people(self):
        self.suggest("Preço")
        self.assertEqual(queue(), [], "uma pessoa só ainda não é um assunto")
        sql(chat("C9", person="S0-2") + msg("M9", "now()", "C9") + done("C9", "now()", said("M9", "Preço")))
        run_all()
        self.assertEqual(queue(), [], "a mesma pessoa em outra conversa")
        self.suggest("Preço")
        q = queue()
        self.assertEqual([(c["name"], c["status"], c["people"], c["complaint"], len(c["examples"])) for c in q], [("Preço", "suggested", 2, 2, 3)])
        sql("UPDATE voc_items SET said_at = now() - interval '40 days'")
        self.assertEqual([(c["name"], c["people"]) for c in queue()], [("Preço", 0)], "números só dos últimos 28 dias")
        self.set_config(rules={"voc": {"min_people": 3}})
        self.assertEqual(queue(), [])

    def test_approve_rename_reject_and_undo(self):
        a, b = self.suggest("Preço", "Clima")
        self.assertEqual(decide({"id": a, "decision": "approve", "name": "Preço dos planos", "key": "preco dos planos"}, {"id": b, "decision": "reject"}), [a, b])
        self.assertEqual(states(), "Preço dos planos:approved Clima:rejected")
        self.assertEqual({c["status"] for c in queue()}, {"approved", "rejected"})
        self.assertEqual(decide({"id": b, "decision": "approve", "name": "Preço dos planos", "key": "preco dos planos"}), [], "nome já usado")
        self.assertEqual(decide({"id": b, "decision": "approve", "by": "  "}), [], "sem responsável")
        self.assertEqual(decide({"id": b, "decision": "approve"}), [b], "voltou atrás")
        self.assertEqual(decide({"id": a, "decision": "approve", "name": "Clima", "key": "clima"}, {"id": b, "decision": "approve", "name": "Tempo", "key": "tempo"}), [b], "o nome ainda era do outro")
        self.suggest("Tempo")
        self.assertEqual(sql(f"SELECT count(*) FROM voc_items WHERE category_id = {b}"), "2", "assunto renomeado recebe as falas novas")
        sql("UPDATE voc_categories SET status = 'rejected', decided_at = now() - interval '31 days'")
        self.assertEqual(queue(), [], "recusada sai da planilha depois de 30 dias")

    def test_merge_never_chains_or_loops(self):
        a, b, c, d = self.suggest("A assunto", "B assunto", "C assunto", "D assunto")
        self.assertEqual(decide({"id": a, "decision": "merge", "target_id": b}), [], "destino ainda não aprovado")
        decide({"id": b, "decision": "approve"}, {"id": c, "decision": "approve"})
        self.assertEqual(decide({"id": b, "decision": "merge", "target_id": c}, {"id": c, "decision": "merge", "target_id": b}), [], "um no outro ao mesmo tempo")
        self.assertEqual(decide({"id": b, "decision": "merge", "target_id": b}), [])
        self.assertEqual(decide({"id": a, "decision": "merge", "target_id": b}, {"id": d, "decision": "merge", "target_id": b}), [a, d])
        self.assertEqual(decide({"id": b, "decision": "merge", "target_id": c}, {"id": d, "decision": "approve"}), [b, d])
        self.assertEqual(states(), "A assunto:merged>C assunto B assunto:merged>C assunto C assunto:approved D assunto:approved", "quem apontava para B passou a C; D foi solto na mesma rodada")
        self.assertEqual(sql("SELECT count(*) FROM voc_mentions WHERE category_name = 'C assunto'"), "3")
        self.assertEqual([x["people"] for x in queue() if x["id"] == int(c)], [3])
        self.suggest("A assunto")
        self.assertEqual(sql("SELECT count(*) FROM voc_mentions WHERE category_name = 'C assunto'"), "4", "fala nova do assunto juntado conta no destino")
        decide({"id": a, "decision": "approve"})
        self.assertEqual(sql("SELECT count(*) FROM voc_mentions WHERE category_name = 'A assunto'"), "2", "desfazer devolve as falas")

    # ---- relatório ----
    def week(self, n, hour=36):
        """Um horário dentro da n-ésima semana completa para trás (0 = a última)."""
        return f"((date_trunc('week', now() {SP}) - ({n} + 1) * interval '7 days' + interval '{hour} hours') {SP})"

    def report(self):
        row = call(EST / "voc-weeks.sql", "workspace_id weeks counts all_ids", WS)[0]
        return js("vocWeeks", [row])[0]

    def test_weekly_report(self):
        for w in range(6):  # 30 pessoas por semana; 5 falam de conexão na última e 3 nas outras
            talks = 5 if w == 0 else 3
            sql("".join(chat(f"W{w}-{i}") + msg(f"MW{w}-{i}", self.week(w), f"W{w}-{i}") + done(f"W{w}-{i}", self.week(w), *([said(f"MW{w}-{i}")] if i < talks else [])) for i in range(30)))
        sql(chat("NAO") + msg("MNAO", self.week(0), "NAO") + chat("DEPOIS") + msg("MDEPOIS", "now()", "DEPOIS") + done("DEPOIS", "now()", said("MDEPOIS")))
        while run_all():  # 100 análises por rodada
            pass
        self.assertEqual([(r["categoria"], r["analisados"], r["fora"]) for r in self.report()["rows"]], [("TODOS OS ASSUNTOS", 30, n) for n in (5, 3, 3, 3)], "nada aprovado: só o total, e o que ficou de fora")
        c = cid("Conexão do WhatsApp")
        decide({"id": c, "decision": "approve"})
        rep = self.report()
        self.assertEqual(len(rep["rows"]), 8)
        total, line = rep["rows"][:2]
        self.assertEqual((total["clientes"], total["percentual"], total["analisados"], total["fora"]), (5, 17, 30, 0), "conversa não analisada e semana atual ficam fora")
        self.assertEqual({k: line[k] for k in ("categoria", "clientes", "percentual", "antes", "tendencia", "recorrente", "reclamacoes")},
                         {"categoria": "Conexão do WhatsApp", "clientes": 5, "percentual": 17, "antes": 10, "tendencia": "Estável", "recorrente": "Sim, em 4 das últimas 4 semanas", "reclamacoes": 5})
        self.assertEqual(line["linha"], sql(f"SELECT to_char({self.week(0)} {SP} - interval '36 hours', 'YYYY-MM-DD') || '|{c}'"))
        decide({"id": c, "decision": "reject"})
        rep = self.report()
        self.assertEqual((len(rep["rows"]), sum(k.endswith(f"|{c}") for k in rep["delete_keys"])), (4, 4), "recusada sai das 4 semanas")

    def test_week_ignores_unread_messages(self):
        sql(chat("X1") + msg("MA", self.week(0, 30), "X1") + done("X1", self.week(0, 30), said("MA")) + chat("X2") + msg("MB", self.week(1, 30), "X2") + msg("MC", self.week(0, 30), "X2") + done("X2", self.week(1, 30)))
        run_all()
        weeks = json.loads(call(EST / "voc-weeks.sql", "workspace_id weeks counts all_ids", WS)[0]["weeks"])
        self.assertEqual([w["people"] for w in weeks[:3]], [1, 1, 0], "quem escreveu e ainda não foi lido não entra na conta")

    def test_week_edges_and_people(self):
        sql(chat("X1", person="P") + chat("X2", person="P") + "".join(msg(f"M{c}{h}", self.week(0, h), c) for c in ("X1", "X2") for h in (0, 167)) + msg("MANTES", self.week(0, -1), "X1") + msg("MDEPOIS", self.week(0, 168), "X1")
            + done("X1", "now()", *[said(m) for m in ("MX10", "MX1167", "MANTES", "MDEPOIS")]) + done("X2", "now()", said("MX20")))
        run_all()
        decide({"id": cid("Conexão do WhatsApp"), "decision": "approve"})
        counts = json.loads(call(EST / "voc-weeks.sql", "workspace_id weeks counts all_ids", WS)[0]["counts"])
        self.assertEqual({c["n"]: c["mentions"] for c in counts if c["category_id"]}, {0: 3, 1: 1}, "domingo 23h fica na semana anterior; segunda 00h da semana atual, fora")
        rows = [r for r in self.report()["rows"] if r["categoria"] != "TODOS OS ASSUNTOS"]
        self.assertEqual([(r["clientes"], r["percentual"]) for r in rows], [(1, 100), (1, 100)], "segunda 00h a domingo 23h59 (Brasília); a mesma pessoa em duas conversas conta uma vez")
        self.assertEqual(rows[0]["antes"], None, "menos de 20 clientes antes: sem comparação")

    def test_items_tab_and_client_without_sheet(self):
        sql(msg("M1", "now() - interval '2 days'") + msg("M0", "now() - interval '29 days'") + done("C1", "now()", said("M1"), said("M0", "Antigo")))
        run_all()
        row = call(EST / "voc-items.sql", "workspace_id items", WS)[0]
        items = js("vocItemRow", json.loads(row["items"]))
        self.assertEqual([(i["cliente"], i["categoria"], i["trecho"], i["agente"]) for i in items], [("Pessoa C1 · WhatsApp · final 1234", "Nova: Conexão do WhatsApp (aguardando decisão)", '"trecho dito"', "Suporte")])
        self.set_config(sheets={})
        self.assertEqual((call(EST / "voc-items.sql", "w i", WS), call(EST / "voc-weeks.sql", "w a b c", WS)), ([], []))
        self.assertEqual(call(EST / "voc-queue.sql", "w has c", WS)[0]["has"], "f")

    def test_chat_rename_and_rollback(self):
        sql(msg("M1", "now()") + done("C1", "now()", said("M1")))
        run_all()
        sql(f"UPDATE chats SET chat_id = 'anon-1' WHERE workspace_id = '{WS}' AND chat_id = 'C1'")
        self.assertEqual(sql(f"SELECT chat_id FROM voc_items WHERE workspace_id = '{WS}'"), "anon-1", "a troca do identificador pela retenção chega às falas")
        run = lambda *a: subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), *a, "--db", TEST_DB], capture_output=True, text=True, encoding="utf-8")
        steps = len([p for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql") and p.name >= "0016"])
        self.assertEqual(run("down", "--steps", str(steps)).returncode, 0)
        self.assertEqual(sql("SELECT to_regclass('voc_items') IS NULL AND to_regclass('voc_mentions') IS NULL"), "t")
        self.assertEqual(run("up").returncode, 0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
