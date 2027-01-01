"""Testes da fábrica de conhecimento (migração 0019, treinador/sql/knowledge-*.sql, analysis-subjects.sql, action-create.sql) (D-083).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_knowledge_<pid>. Dados fictícios.
As consultas são as mesmas embutidas em GPTM | TREINADOR | CONHECIMENTO | FONTES, REGISTRO e SUGESTAO.
Uso: python -I tests/db/test_knowledge.py
"""
from __future__ import annotations

import concurrent.futures
import json
import os
import pathlib
import re
import subprocess
import sys
import unicodedata
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
os.environ.setdefault("GPTM_DB_KEEP_OPEN", "1")
from pg import PgError, psql  # noqa: E402

TEST_DB = f"gptm_intel_test_knowledge_{os.getpid()}"
WS, OTHER = "WSKNOW1", "WSKNOW2"
CORE, TRE = (REPO / "workflows" / m / "sql" for m in ("core", "treinador"))
SITE, DOCS = "https://site.exemplo/sitemap.xml", "https://docs.exemplo/llms.txt"
CONFIG = {"shadow_mode": True, "alerts": {}, "crm": {}, "sheets": {"spreadsheet_id": "ficticia"}, "rules": {"knowledge_draft": {"sources": [{"name": "Site", "url": SITE, "exclude": ["/en"]}]}},
          "analysis": {"workspace_id": WS, "agent_id": "AN", "tasks": {t: {"prompt_version": "v1"} for t in ("knowledge_cluster", "knowledge_draft")}, "excluded_context_prefixes": ["gptm-lab-"], "excluded_chat_types": ["WIDGET"]}}
MONDAY = "date_trunc('week', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'"
TEXT, MINE = "A entrega leva 5 dias úteis para todo o Brasil.", "A loja abre aos sábados, das 9h às 13h."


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
    out = sql(f"\\pset null '~'\nPREPARE s AS {query};\nEXECUTE s({', '.join(lit(p) for p in params)});")
    names = columns.split()
    return [dict(zip(names, line.split("|"))) for line in out.splitlines() if line.count("|") >= len(names) - 1]


def run(name: str, columns: str, *params) -> list[dict]:
    return call(TRE / f"knowledge-{name}.sql", columns, *params)


def numbers(row: dict) -> tuple[int, ...]:
    return tuple(int(v) for v in row.values())


def norm(text: str) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", plain).strip()


def event(question="Qual o prazo?", ws=WS, context="CANAL-1", kind="onLackKnowLedge", status="processed", ago="0", **body) -> int:
    payload = {"assistantId": "AG", "question": question, "channel": "Z_API", "contextId": context, **body}
    return int(sql(f"INSERT INTO inbound_events (workspace_id, event_type, dedupe_key, payload, status, received_at) VALUES ('{ws}', '{kind}', gen_random_uuid()::text, {lit(payload)}, '{status}', now() - interval '{ago}') RETURNING id").splitlines()[0])


def new(ws="") -> list[dict]:
    return run("questions-new", "ws event_id agent_id question", ws)


def register(ws="") -> tuple[int, ...]:
    """O que o REGISTRO faz com os avisos novos. Devolve (registradas, repetidas)."""
    return numbers(run("questions-save", "registered repeated", [{"workspace_id": r["ws"], "event_id": int(r["event_id"]), "agent_id": r["agent_id"], "question": r["question"], "norm": norm(r["question"])} for r in new(ws)])[0])


def ask(*questions, ws=WS, ago="0") -> None:
    for i, q in enumerate(questions):
        event(q, ws, f"CANAL-{i}", ago=ago)
    register(ws)


def body(ref, text, title="T", kind="PAGINA") -> dict:
    return {"ref": ref, "kind": kind, "title": title, "body": text}


def save(origin, texts=(), ws=WS, listed=None, read=None, removed=False, at="now()") -> tuple[int, ...]:
    refs = sorted({re.sub(r"#\d+$", "", t["ref"]) for t in texts})
    return numbers(run("source-save", "sources changed gone", ws, {"origin": origin, "read_at": sql(f"SELECT {at}"), "removed": removed, "listed": refs if listed is None else listed, "read": refs if read is None else read, "texts": list(texts)})[0])


def read_all(ws=WS) -> None:
    save("agent:AG", [body("behavior", "Seja cordial.", "Comportamento", "COMPORTAMENTO")], ws)
    save(SITE, [body("https://site.exemplo/entrega", TEXT, "Entrega")], ws)


def jobs(limit="10", ws="") -> tuple[int, ...]:
    return numbers(run("jobs", "cluster draft", ws, limit)[0])


def answer(task, output=None, ws=WS, where="true") -> None:
    """Os jobs pendentes da tarefa, analisados como o ANALISTA | EXECUTOR faria."""
    sql(f"""DO $d$ DECLARE j record; r bigint; BEGIN FOR j IN SELECT id FROM analysis_jobs WHERE workspace_id = '{ws}' AND job_type = '{task}' AND status = 'pending' AND {where} ORDER BY id LOOP
      INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output)
      VALUES ('{ws}', '{task}', 'v1', '{ws}', 'AN', gen_random_uuid()::text, 1, true, true, {lit(output or {})}::jsonb) RETURNING id INTO r;
      UPDATE analysis_jobs SET status = 'done', finished_at = now(), result_run_id = r WHERE id = j.id; END LOOP; END $d$""")


def results(ws="") -> list[dict]:
    return run("results", "ws job_id job_type subject run_id output batch groups texts", ws)


def apply(payload, ws=WS) -> tuple[int, ...]:
    return numbers(run("apply", "consumed created grouped suggestions replaced", ws, payload)[0])


def cluster(*groups, ws=WS) -> tuple[int, ...]:
    """groups: (rótulo, [perguntas], id do grupo). Agenda, responde e aplica uma rodada."""
    jobs(ws=ws)
    answer("knowledge_cluster", ws=ws)
    row = next(r for r in results(ws) if r["job_type"] == "knowledge_cluster")
    ids = {q["question"]: q["id"] for q in json.loads(row["batch"])}
    return apply({"job_id": int(row["job_id"]), "groups": [{"label": g[0], "questions": [ids[q] for q in g[1]], "group_id": g[2] if len(g) > 2 else None} for g in groups]}, ws)


def draft(label="Prazo", ws=WS, **k) -> tuple[int, ...]:
    """Agenda, responde e aplica a análise do grupo."""
    jobs(ws=ws)
    g = gid(label, ws)
    answer("knowledge_draft", ws=ws, where=f"subject_id = '{g}'")
    row = next(r for r in results(ws) if r["subject"] == g)
    return apply({"job_id": int(row["job_id"]), "suggestion": {"run_id": int(row["run_id"]), "cause": "missing_training", "explanation": "Falta o prazo.", "draft_text": TEXT, "sources": [], "creates_training": True, **k}}, ws)


def gid(label="Prazo", ws=WS) -> str:
    return sql(f"SELECT id FROM question_groups WHERE workspace_id = '{ws}' AND label = '{label}'")


def groups(ws=WS) -> str:
    return sql(f"SELECT string_agg(label || ':' || status || ':' || (SELECT count(*) FROM unanswered_questions q WHERE q.group_id = g.id) || CASE WHEN reopened_at IS NULL THEN '' ELSE '+' END, ' ' ORDER BY id) FROM question_groups g WHERE workspace_id = '{ws}'")


def request(ws="") -> list[str]:
    """Pedidos de aprovação dos textos prontos, como o SUGESTAO faz. Devolve os status."""
    rows = run("to-request", "ws id agent label text", ws)
    made = call(CORE / "action-create.sql", "ord ws key action_id status created", [{"workspace_id": r["ws"], "action_type": "create_training", "source": "treinador:conhecimento", "idempotency_key": f"training:{r['id']}", "summary": r["label"],
        "payload": {"method": "POST", "path": f"/v2/agent/{r['agent']}/trainings", "body": {"type": "TEXT", "text": r["text"]}}, "requires_approval": True, "expires_minutes": 43200} for r in rows])
    run("link", "id", [{"workspace_id": m["ws"], "suggestion_id": int(m["key"].split(":")[1]), "action_id": int(m["action_id"])} for m in made])
    return [m["status"] for m in made]


def act(status, ago="1 hour", ws=WS) -> None:
    """O destino do último pedido: executed, rejected, expired..."""
    sql(f"UPDATE external_actions SET status = '{status}', approved_by = CASE WHEN '{status}' <> 'expired' THEN 'Ana' END, approved_at = CASE WHEN '{status}' <> 'expired' THEN now() - interval '{ago}' END, "
        f"executed_at = CASE WHEN '{status}' = 'executed' THEN now() - interval '{ago}' END, updated_at = now() - interval '{ago}' WHERE id = (SELECT max(id) FROM external_actions WHERE workspace_id = '{ws}')")


def sync(ws="") -> tuple[int, ...]:
    return numbers(run("sync", "closed reopened", ws)[0])


def decide(*items, ws=WS) -> tuple[list[str], int, int]:
    row = run("decide", "ws applied texts cancelled", ws, [{"id": i, "decision": d, "by": b, "value": v} for i, d, b, v in items])[0]
    return json.loads(row["applied"]), int(row["texts"]), int(row["cancelled"])


def queue(ws=WS) -> list[dict]:
    return json.loads(run("queue", "ws sheet groups", ws)[0]["groups"])


def older(days, ws=WS) -> None:
    """Passa o tempo: tudo fica `days` dias mais velho."""
    d = f"- interval '{days} days'"
    sql(f"UPDATE unanswered_questions SET asked_at = asked_at {d}, created_at = created_at {d} WHERE workspace_id = '{ws}'; UPDATE inbound_events SET received_at = received_at {d} WHERE workspace_id = '{ws}';"
        f"UPDATE question_groups SET created_at = created_at {d}, decided_at = decided_at {d}, reopened_at = reopened_at {d} WHERE workspace_id = '{ws}'; UPDATE knowledge_suggestions SET created_at = created_at {d} WHERE workspace_id = '{ws}';"
        f"UPDATE analysis_jobs SET created_at = created_at {d}, covered_until = covered_until {d} WHERE workspace_id = '{ws}'; UPDATE knowledge_sources SET checked_at = checked_at {d} WHERE workspace_id = '{ws}'")


def subject(ws=WS) -> dict:
    j = json.loads(sql(f"SELECT jsonb_build_object('job_id', id, 'workspace_id', workspace_id, 'job_type', job_type, 'subject_type', subject_type, 'subject_id', subject_id) FROM analysis_jobs WHERE workspace_id = '{ws}' AND status = 'pending' ORDER BY id LIMIT 1"))
    row = call(CORE / "analysis-subjects.sql", "job_id ws agent model version enabled allowed messages rules record", [j], "200")[0]
    return {**row, "messages": json.loads(row["messages"]), "record": None if row["record"] == "~" else json.loads(row["record"])}


class KnowledgeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE knowledge_suggestions, unanswered_questions, question_groups, knowledge_sources, external_actions, analyst_runs, analysis_jobs, inbound_events, chats, agents, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}'); INSERT INTO agents (workspace_id, agent_id, name, role, api_status) VALUES ('{w}', 'AG', 'Suporte', 'analyzed', 'ACTIVE'), ('{w}', 'AN', 'Analista', 'analyst', 'ACTIVE');"
                      f"INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, {lit(CONFIG)}, 'teste');" for w in (WS, OTHER)))

    # ---------- registro ----------
    def test_only_real_questions_of_analyzed_agents(self):
        good = [event("Primeira?"), event("Segunda?", ago="89 days"), event("Terceira?", assistantId="", agentId="AG")]
        event("Analista?", assistantId="AN"); event("Desconhecido?", assistantId="XX"); event("Lab?", context="gptm-lab-1"); event("Widget?", channel="WIDGET")
        event("Outro tipo?", kind="onTransfer"); event("Na fila?", status="pending"); event("Velha?", ago="91 days")
        sql(f"INSERT INTO chats (workspace_id, chat_id, context_id, chat_type, is_synthetic) VALUES ('{WS}', 'H1', 'CANAL-S', 'Z_API', true), ('{WS}', 'H2', 'CANAL-W', 'WIDGET', false)")
        event("Sintetica?", context="CANAL-S"); event("Widget pelo chat?", context="CANAL-W")
        self.assertEqual([int(r["event_id"]) for r in new(WS)], good)
        event("De outro?", ws=OTHER)
        self.assertEqual(len(new()), 4)
        rows = new()
        self.assertEqual(register(), (4, 0))
        again = [{"workspace_id": r["ws"], "event_id": int(r["event_id"]), "agent_id": r["agent_id"], "question": r["question"], "norm": "x"} for r in rows]
        self.assertEqual(numbers(run("questions-save", "a b", again)[0]), (0, 0), "duas execuções com a mesma lista")
        self.assertEqual((new(), register()), ([], (0, 0)), "cada aviso entra uma vez")
        event("Depois?")
        for change in ("UPDATE tenants SET status = 'paused'", "UPDATE tenant_configs SET config = jsonb_set(config, '{analysis,tasks,knowledge_cluster,enabled}', 'false')", "UPDATE tenant_configs SET config = config #- '{analysis,tasks,knowledge_cluster}'"):
            sql(change + f" WHERE workspace_id = '{WS}'")
            self.assertEqual(new(WS), [], change)
            sql(f"UPDATE tenants SET status = 'active'; UPDATE tenant_configs SET config = {lit(CONFIG)}")

    def test_an_identical_question_joins_its_group_for_free(self):
        ask("Qual o prazo?"); read_all(); cluster(("Prazo", ["Qual o prazo?"]))
        event("qual o PRAZO"); event("Qual o prazo de troca?"); event("Qual o prazo?", ws=OTHER); event("?!")
        self.assertEqual(register(), (4, 1), "a mesma pergunta em outro cliente não entra no grupo deste")
        self.assertEqual(groups(), "Prazo:open:2")
        self.assertEqual(sql("SELECT count(*) FROM knowledge_batch('" + WS + "', 'AG', now())"), "1", "pergunta vazia não vai à IA")
        e = event("De outro?", ws=OTHER)
        self.assertEqual(numbers(run("questions-save", "a b", [{"workspace_id": WS, "event_id": e, "agent_id": "AG", "question": "x", "norm": "x"}])[0]), (0, 0), "evento de outro cliente")

    # ---------- fontes ----------
    def test_agents_are_read_only_when_needed(self):
        due = lambda ws=WS: [r["agent"] for r in run("agents-due", "ws agent name read_at", ws)]
        self.assertEqual(due(), [], "sem pergunta, não lê")
        ask("Qual o prazo?")
        self.assertEqual((due(), due(OTHER)), (["AG"], []))
        read_all()
        self.assertEqual(due(), [], "uma vez por semana")
        for at, expected in ((MONDAY, []), (f"{MONDAY} - interval '1 second'", ["AG"])):
            sql(f"UPDATE knowledge_sources SET checked_at = {at} WHERE origin = 'agent:AG'")
            self.assertEqual(due(), expected, at)
        read_all(); cluster(("Prazo", ["Qual o prazo?"]))
        sql(f"UPDATE knowledge_sources SET checked_at = {MONDAY} - interval '1 second'")
        self.assertEqual(due(), ["AG"], "grupo à espera de análise")
        read_all(); draft()
        sql(f"UPDATE knowledge_sources SET checked_at = {MONDAY} - interval '1 second'")
        self.assertEqual(due(), [], "nada esperando")
        read_all(); decide((gid(), "dismissed", "Ana", None)); decide((gid(), "open", "Ana", None))
        self.assertEqual(due(), ["AG"], "a pergunta voltou: relê antes de analisar, na mesma semana")

    def test_public_sources_once_a_week(self):
        due = lambda ws=WS: [(r["url"], r["name"], json.loads(r["exclude"])) for r in run("sources-due", "ws url name exclude read_at", ws)]
        self.assertEqual(due(), [(SITE, "Site", ["/en"])])
        save(SITE, [body("https://site.exemplo/a", "x")])
        self.assertEqual((due(), len(due(OTHER))), ([], 1))
        sql(f"UPDATE knowledge_sources SET checked_at = {MONDAY} - interval '1 second'")
        self.assertEqual(len(due()), 1)
        for change in ("jsonb_set(config, '{analysis,tasks,knowledge_draft,enabled}', 'false')", "config #- '{rules,knowledge_draft}'", "jsonb_set(config, '{rules,knowledge_draft,sources}', '\"x\"')"):
            sql(f"UPDATE tenant_configs SET config = {change}")
            self.assertEqual([u for u, *_ in due() if u != "~"], [], change)
            sql(f"UPDATE tenant_configs SET config = {lit(CONFIG)}")

    def test_source_keeps_what_could_not_be_read(self):
        a, b, c = (f"https://site.exemplo/{x}" for x in "abc")
        self.assertEqual(save(SITE, [body(a, "1"), body(f"{a}#2", "2"), body(b, "b"), body(c, "c")]), (1, 4, 0))
        self.assertEqual(save(SITE, [body(a, "1"), body(f"{a}#2", "2"), body(b, "b"), body(c, "c")]), (1, 0, 0), "repetir não muda nada")
        self.assertEqual(save(SITE, [body(a, "1 nova")], listed=[a, b], read=[a]), (1, 1, 2), "a menor perde a continuação; a c saiu do site; a b falhou e fica")
        self.assertEqual(sql(f"SELECT string_agg(ref || '=' || body, ' ' ORDER BY ref) FROM knowledge_texts WHERE workspace_id = '{WS}'"), f"{a}=1 nova {b}=b")
        save("agent:AG", [body("behavior", "x")]); save(SITE, [body(a, "x")], OTHER)
        self.assertEqual(save("agent:AG", removed=True), (1, 0, 1), "agente que não existe mais")
        self.assertEqual(sql("SELECT string_agg(workspace_id || ':' || ref, ' ' ORDER BY workspace_id, ref) FROM knowledge_texts"), f"{WS}:{a} {WS}:{b} {OTHER}:{a}")

    # ---------- agendamento ----------
    def test_group_first_then_analyse(self):
        ask("Qual o prazo?", "Chega quando?", "Abre sabado?")
        self.assertEqual(jobs(), (0, 0), "antes de ler o agente")
        read_all()
        self.assertEqual((jobs(), jobs()), ((1, 0), (0, 0)))
        self.assertEqual(cluster(("Prazo", ["Qual o prazo?", "Chega quando?"]), ("Sabado", ["Abre sabado?"])), (1, 2, 3, 0, 0))
        self.assertEqual((jobs(), jobs()), ((0, 2), (0, 0)))
        self.assertEqual(sql("SELECT string_agg(subject_type || subject_id, ' ' ORDER BY id) FROM analysis_jobs WHERE job_type = 'knowledge_draft'"), f"question_group{gid()} question_group{gid('Sabado')}", "o mais perguntado primeiro")
        ask("Pergunta nova?")
        self.assertEqual(jobs(), (0, 0), "registrada depois da leitura: espera a próxima")

    def test_drafts_wait_for_every_source(self):
        ask("Qual o prazo?"); save("agent:AG", [body("behavior", "x")]); cluster(("Prazo", ["Qual o prazo?"]))
        self.assertEqual(jobs(), (0, 0), "o site ainda não foi lido")
        save(SITE, [body("https://site.exemplo/a", "x")], OTHER)
        self.assertEqual(jobs(), (0, 0), "a leitura de outro cliente não conta")
        save(SITE, [body("https://site.exemplo/a", "x")], at="now() - interval '60 days'")
        self.assertEqual(jobs(), (0, 1), "leitura antiga serve: fonte fora do ar não trava a análise")

    def test_weekly_limit_and_failures(self):
        names = [f"Pergunta {w}?" for w in ("um", "dois", "tres", "quatro")]
        ask(*names); read_all(); cluster(*[(n, [n]) for n in names])
        self.assertEqual((jobs("3"), jobs("3")), ((0, 3), (0, 0)), "três por semana")
        sql("UPDATE analysis_jobs SET status = 'failed', finished_at = now() WHERE job_type = 'knowledge_draft'")
        self.assertEqual(jobs("3"), (0, 0), "a que falhou conta, e espera a próxima leitura")
        self.assertEqual(jobs("10"), (0, 1), "só a que não foi tentada")
        older(8); read_all()
        self.assertEqual(jobs("3"), (0, 3), "outra semana")

    def test_failed_grouping_waits_for_the_next_reading(self):
        ask("Qual o prazo?"); read_all(); jobs()
        sql("UPDATE analysis_jobs SET status = 'failed', finished_at = now()")
        self.assertEqual(jobs(), (0, 0))
        read_all()
        self.assertEqual(jobs(), (1, 0))

    def test_switched_off(self):
        ask("Qual o prazo?"); read_all()
        for change in ("UPDATE tenants SET status = 'paused'", "UPDATE tenant_configs SET config = config #- '{analysis,tasks,knowledge_cluster}'", "UPDATE agents SET role = 'ignored' WHERE agent_id = 'AG'", "UPDATE knowledge_sources SET removed = true"):
            sql(change)
            self.assertEqual(jobs(), (0, 0), change)
            sql(f"UPDATE tenants SET status = 'active'; UPDATE tenant_configs SET config = {lit(CONFIG)}; UPDATE agents SET role = 'analyzed' WHERE agent_id = 'AG'; UPDATE knowledge_sources SET removed = false")
        self.assertEqual(jobs(), (1, 0))

    def test_batches_of_thirty(self):
        sql("WITH e AS (INSERT INTO inbound_events (workspace_id, event_type, dedupe_key, payload, status) SELECT '" + WS + "', 'onLackKnowLedge', 'k' || i, '{}', 'processed' FROM generate_series(1, 70) i RETURNING id) "
            "INSERT INTO unanswered_questions (workspace_id, agent_id, event_id, question, question_norm, asked_at) SELECT '" + WS + "', 'AG', id, 'P ' || (row_number() OVER ()) % 35, 'p ' || (row_number() OVER ()) % 35, now() FROM e")
        read_all(); jobs(); answer("knowledge_cluster")
        row = results()[0]
        batch = json.loads(row["batch"])
        self.assertEqual(len({q["question"] for q in batch}), 30, "30 diferentes")
        self.assertEqual(apply({"job_id": int(row["job_id"]), "groups": [{"group_id": None, "label": "Todas", "questions": [q["id"] for q in batch]}]}), (1, 1, 60, 0, 0), "as idênticas vão junto")
        self.assertEqual((jobs(), jobs()), ((1, 0), (0, 0)), "as outras 5 na rodada seguinte; nenhuma análise com agrupamento em aberto")

    # ---------- aplicar ----------
    def test_grouping_is_applied_once_and_stays_in_the_agent(self):
        ask("Qual o prazo?", "Chega quando?", "Solta?"); ask("Alheia?", "Solta?", ws=OTHER); read_all(); read_all(OTHER)
        cluster(("Alheio", ["Alheia?"]), ws=OTHER)
        jobs(); answer("knowledge_cluster")
        row = results(WS)[0]
        ids = [q["id"] for q in json.loads(row["batch"]) if q["question"] != "Solta?"]
        event("Qual o prazo"); register()
        foreign = int(sql(f"SELECT id FROM unanswered_questions WHERE workspace_id = '{OTHER}' AND question = 'Solta?'"))
        p = {"job_id": int(row["job_id"]), "groups": [{"group_id": int(gid("Alheio", OTHER)), "label": "Prazo", "questions": ids + [foreign]}]}
        self.assertEqual(apply(p, OTHER), (0, 0, 0, 0, 0), "job de outro cliente")
        self.assertEqual(apply(p), (1, 1, 3, 0, 0), "grupo de outro cliente vira um novo; a idêntica que chegou depois entra junto")
        self.assertEqual(apply(p), (0, 0, 0, 0, 0), "uma vez só")
        self.assertEqual((groups(), groups(OTHER)), ("Prazo:open:3", "Alheio:open:1"))

    def test_same_time(self):
        ask("Qual o prazo?"); read_all()
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            self.assertEqual(sum(r[0] for r in pool.map(lambda _: jobs(), range(4))), 1)
        answer("knowledge_cluster")
        row = results()[0]
        p = {"job_id": int(row["job_id"]), "groups": [{"group_id": None, "label": "Prazo", "questions": [q["id"] for q in json.loads(row["batch"])]}]}
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            self.assertEqual(sorted(r[0] for r in pool.map(lambda _: apply(p), range(4))), [0, 0, 0, 1])
        self.assertEqual(groups(), "Prazo:open:1")

    def test_an_old_answer_never_replaces_a_person(self):
        ask("Qual o prazo?", "Abre sabado?"); read_all(); cluster(("Prazo", ["Qual o prazo?"]), ("Sabado", ["Abre sabado?"])); jobs(); answer("knowledge_draft")
        decide((gid(), "text", "Ana", MINE), (gid("Sabado"), "dismissed", "Ana", None))
        for r in results():
            self.assertEqual(apply({"job_id": int(r["job_id"]), "suggestion": {"run_id": int(r["run_id"]), "cause": None, "explanation": "x", "draft_text": TEXT, "sources": [], "creates_training": True}}), (1, 0, 0, 0, 0))
        self.assertEqual(sql("SELECT string_agg(author || ':' || draft_text, ' ') FROM knowledge_suggestions"), f"person:{MINE}")
        self.assertEqual(results(), [])

    def test_results_say_where_each_text_came_from(self):
        ask("Qual o prazo?"); read_all(); save("agent:ZZ", [body("training:Z", "de outro agente")]); cluster(("Prazo", ["Qual o prazo?"])); jobs(); answer("knowledge_draft", {"cause": "behavior"})
        row = results()[0]
        self.assertEqual(json.loads(row["texts"]), {"behavior": {"title": "Comportamento", "own": True}, "https://site.exemplo/entrega": {"title": "Entrega", "own": False}})
        self.assertEqual((json.loads(row["output"]), row["batch"], row["groups"]), ({"cause": "behavior"}, "~", "~"))

    # ---------- pedido de treinamento ----------
    def ready(self, **k):
        ask("Qual o prazo?", ago="2 hours"); read_all(); cluster(("Prazo", ["Qual o prazo?"]))
        self.assertEqual(draft(**k), (1, 0, 0, 1, 0))

    def test_nothing_is_created_without_approval(self):
        self.ready()
        self.assertEqual((request(), request()), (["pending_approval"], []), "um pedido só")
        row = json.loads(sql("SELECT to_jsonb(a) FROM external_actions a"))
        self.assertEqual((row["requires_approval"], row["approved_by"], row["payload"]), (True, None, {"method": "POST", "path": "/v2/agent/AG/trainings", "body": {"type": "TEXT", "text": TEXT}}))
        self.assertEqual(sync(), (0, 0))
        self.assertEqual(queue()[0]["action_status"], "pending_approval")
        with self.assertRaises(PgError):
            sql("UPDATE external_actions SET status = 'approved'")
        actions = json.loads(call(CORE / "approval-queue.sql", "ws actions", WS)[0]["actions"])
        self.assertEqual((actions[0]["agent_name"], actions[0]["contact_name"]), ("Suporte", None))

    def test_a_draft_without_source_is_not_requested(self):
        self.ready(creates_training=False)
        self.assertEqual(request(), [])
        self.assertEqual((queue()[0]["draft_text"], queue()[0]["waiting"]), (TEXT, False))

    def test_a_text_not_yet_requested_dies_with_the_question(self):
        self.ready()
        decide((gid(), "dismissed", "Ana", None))
        self.assertEqual(request(), [], "encerrada antes do pedido")
        decide((gid(), "open", "Ana", None))
        self.assertEqual((request(), queue()[0]["waiting"]), ([], True), "reaberta: vale a análise nova, não o texto antigo")

    def test_created_then_asked_again(self):
        self.ready(); request(); act("executed")
        self.assertEqual((sync(), sync()), ((1, 0), (0, 0)))
        self.assertEqual(groups(), "Prazo:resolved:1")
        event("Qual o prazo?", ago="55 minutes"); register()
        self.assertEqual(sync(), (0, 0), "cinco minutos depois: o agente ainda está aprendendo")
        event("QUAL O PRAZO"); register()
        self.assertEqual((sync(), sync()), ((0, 1), (0, 0)))
        self.assertEqual(groups(), "Prazo:open:3+")
        self.assertEqual(request(), [], "o texto antigo não é pedido de novo")
        self.assertEqual(jobs(), (0, 0), "antes de reler o agente")
        read_all()
        self.assertEqual(draft(draft_text=MINE), (1, 0, 0, 1, 0))
        self.assertEqual(request(), ["pending_approval"])
        self.assertEqual(sync(), (0, 0), "o treinamento de antes não fecha a pergunta de novo")

    def test_rejected_stays_closed(self):
        self.ready(); request(); act("rejected")
        self.assertEqual(sync(), (1, 0))
        event("Qual o prazo?"); register()
        self.assertEqual((sync(), groups()), ((0, 0), "Prazo:dismissed:2"), "descartada não volta sozinha")
        self.assertEqual(sql("SELECT decided_by FROM question_groups"), "Ana")

    def test_expired_comes_back_only_if_asked_again(self):
        self.ready(); request(); act("expired")
        self.assertEqual((sync(), request()), ((0, 0), []))
        event("Qual o prazo?"); register()
        self.assertEqual((sync(), sync()), ((0, 1), (0, 0)))

    def test_uncertain_is_left_to_a_person(self):
        self.ready(); request(); act("uncertain"); event("Qual o prazo?"); register()
        self.assertEqual((sync(), request(), groups()), ((0, 0), [], "Prazo:open:2"))

    def test_link_checks_the_request(self):
        self.ready(); request()
        sql("UPDATE knowledge_suggestions SET action_id = NULL")
        s, a = sql("SELECT id FROM knowledge_suggestions"), sql("SELECT id FROM external_actions")
        insert = "INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, requires_approval, status, expires_at) SELECT '{}', action_type, source, '{}', payload, payload_hash, true, 'pending_approval', now() FROM external_actions WHERE id = {} RETURNING id"
        foreign, another = (sql(insert.format(w, key, a)).splitlines()[0] for w, key in ((OTHER, f"training:{s}"), (WS, "training:999999")))
        for item in ((OTHER, s, a), (OTHER, s, foreign), (WS, s, foreign), (WS, s, another), (WS, int(s) + 1, a)):
            self.assertEqual(run("link", "id", [dict(zip(("workspace_id", "suggestion_id", "action_id"), item))]), [], item)
        self.assertEqual(run("link", "id", [{"workspace_id": WS, "suggestion_id": s, "action_id": a}]), [{"id": s}])

    # ---------- decisões na planilha ----------
    def test_people_decide(self):
        self.ready(); request()
        g = gid()
        self.assertEqual(decide((g, "text", "Ana", "curto"), (g, "text", "Ana", "x" * 1001)), ([], 0, 0))
        self.assertEqual(decide((g, "resolved", " ", None)), ([], 0, 0), "sem responsável")
        self.assertEqual(decide((g, "gone", "Ana", None), ("999999", "resolved", "Ana", None)), ([], 0, 0))
        self.assertEqual(decide((g, "resolved", "Ana", None), ws=OTHER), ([], 0, 0), "de outro cliente")
        self.assertEqual(decide((g, "text", "Ana", MINE)), ([g], 1, 1), "troca o texto e cancela o pedido de antes")
        self.assertEqual(decide((g, "text", "Bia", MINE)), ([], 0, 0), "mesmo texto")
        self.assertEqual((queue()[0]["draft_text"], queue()[0]["author"], queue()[0]["waiting"]), (MINE, "person", False))
        self.assertEqual((request(), sql("SELECT string_agg(status || ':' || COALESCE(error, ''), ' ' ORDER BY id) FROM external_actions")), (["pending_approval"], "cancelled:training_replaced pending_approval:"))
        self.assertEqual(decide((g, "dismissed", "Ana", None)), ([g], 0, 1))
        self.assertEqual((sync(), decide((g, "dismissed", "Bia", None))), ((0, 0), ([], 0, 0)))
        self.assertEqual(decide((g, "open", "Ana", None)), ([g], 0, 0))
        self.assertEqual((groups(), request()), ("Prazo:open:1+", []))
        self.assertEqual(decide((g, "text", "Ana", MINE)), ([], 0, 0), "já é o texto mais novo")

    def test_a_created_training_is_never_cancelled(self):
        self.ready(); request(); act("executed"); sync()
        g = gid()
        self.assertEqual(decide((g, "text", "Ana", MINE)), ([g], 1, 0))
        self.assertEqual((groups(), request()), ("Prazo:open:1", ["pending_approval"]))
        self.assertEqual(sync(), (0, 0), "espera o pedido novo")

    def test_queue(self):
        ask("Qual o prazo?", "Chega quando?", "Abre sabado?"); event("qual o prazo", context="CANAL-0"); register(); ask("Alheia?", ws=OTHER); read_all()
        cluster(("Sabado", ["Abre sabado?"]), ("Prazo", ["Qual o prazo?", "Chega quando?"]))
        first, second = queue()
        self.assertEqual((first["label"], first["times"], first["chats"], len(first["examples"]), first["waiting"], first["agent_name"]), ("Prazo", 3, 2, 3, True, "Suporte"))
        self.assertEqual((second["label"], second["sources"], second["agent_removed"]), ("Sabado", [], False))
        self.assertEqual(queue(OTHER), [])
        decide((gid(), "resolved", "Ana", None))
        self.assertEqual([g["label"] for g in queue()], ["Sabado", "Prazo"], "abertas primeiro")
        older(31)
        self.assertEqual([g["label"] for g in queue()], ["Sabado"], "encerrada há mais de 30 dias sai")
        sql(f"UPDATE tenant_configs SET config = config #- '{{sheets,spreadsheet_id}}' WHERE workspace_id = '{WS}'")
        self.assertEqual(run("queue", "ws sheet groups", WS)[0]["sheet"], "f")

    # ---------- o que a IA lê ----------
    def context(self, label="Prazo") -> list[tuple[str, str]]:
        return [tuple(r.split("|")) for r in sql(f"SELECT role, id FROM knowledge_context('{WS}', {gid(label)}) ORDER BY n").splitlines()]

    def test_context_finds_the_answer(self):
        pages = [body(f"https://site.exemplo/p{i}", f"Nossa empresa vende o produto {i} para você.", f"Produto {i}") for i in range(20)]
        pages += [body("https://site.exemplo/envio", "As entregas chegam em 5 dias úteis.", "Envio"), body("https://site.exemplo/trocas", "A troca é grátis.", "Trocas")]
        ask("Em quantos dias voces entregam o produto?"); save(SITE, pages)
        save("agent:AG", [body("training:T1", "Não falamos de preços.", "A", "TREINAMENTO"), body("training:T2", "A entrega é rápida.", "B", "TREINAMENTO"), body("behavior", "Cordial.", "C", "COMPORTAMENTO"), body("behavior#2", "Breve.", "C", "COMPORTAMENTO"),
                          body("profile", "Loja.", "P", "PERFIL"), body("unread", "https://x.exemplo", "N", "FONTES_NAO_LIDAS")])
        save("agent:ZZ", [body("training:Z", "entrega dias produto", "Z", "TREINAMENTO")]); save(DOCS, [body("https://docs.exemplo/a", "entrega dias produto")]); save(SITE, [body("https://site.exemplo/alheia", "entrega dias")], OTHER)
        cluster(("Prazo", ["Em quantos dias voces entregam o produto?"]))
        got = self.context()
        system = [i for r, i in got if r == "system"]
        self.assertEqual(len([i for i in system if i.startswith("https://")]), 8, "até 8 trechos públicos")
        self.assertEqual(system[7], "https://site.exemplo/envio", "o mais parecido fica por último entre os públicos, com ou sem acento")
        self.assertEqual(system[8:], ["training:T2", "profile", "unread", "behavior", "behavior#2"], "depois o que é do agente; treinamento sem nada em comum não vai")
        self.assertEqual(got[-1][0], "user", "a pergunta por último")
        self.assertFalse([i for i in system if "alheia" in i or "docs." in i or i == "training:Z"], "nada de outro cliente, de outro agente nem de fonte não configurada")

    def test_context_ranking(self):
        """Cada regra da busca, com a página errada sempre na frente pela ordem do endereço (a) e a certa depois (z)."""
        u, filler = "https://site.exemplo/", [("m%d" % i, "T", "Texto sobre a loja.") for i in range(12)]
        cases = {
            "sem acento na página": ("Qual o preço?", [("z", "T", "Tabela de preco.")], ["z"]),
            "sem acento na pergunta": ("Tem promocao?", [("z", "T", "Promoção de verão.")], ["z"]),
            "plural de palavra inglesa": ("Como crio um webhook?", [("z", "T", "Os webhooks do agente.")], ["z"]),
            "palavra rara pesa mais": ("A loja abre domingo?", [("z", "T", "No domingo.")], ["z"]),
            "quem fala mais do assunto": ("E o frete?", [("a", "T", "O frete."), ("z", "T", "Frete normal, frete rápido, frete grátis.")], ["z", "a"]),
            "assunto no título": ("E o frete?", [("a", "T", "O frete."), ("z", "Frete", "Tabela por região.")], ["z", "a"]),
            "plural terminado em ns": ("E as mensagens?", [("z", "T", "Cada mensagem.")], ["z"]),
            "cada palavra conta uma vez": ("Promoção do frete?", [("a", "T", "Promoção."), ("z", "T", "Frete e frete.")], ["z", "a"]),
            "palavra de pergunta não é assunto": ("Quanto custa, você consegue o frete?", [("a", "T", "Quanto você consegue? Quantos podem?"), ("z", "T", "O frete.")], ["z"]),
            "até 3 trechos por página": ("E o frete?", [(f"a#{i}" if i > 1 else "a", "Frete", "Frete e frete.") for i in range(1, 7)] + [("z", "T", "O frete.")], ["a", "a#2", "a#3", "z"]),
        }
        for name, (question, pages, want) in cases.items():
            with self.subTest(name):
                self.setUp()
                ask(question); read_all(); save(SITE, [body(u + r, text, title) for r, title, text in [*filler, *pages]])
                cluster(("Assunto", [question]))
                got = [i.replace(u, "") for r, i in self.context("Assunto") if i.startswith(u)][::-1]
                self.assertEqual(got[:len(want)], want)
                self.assertEqual([r for r in got if r in {p[0] for p in pages}], want, "o que não tem o assunto não vai")

    def test_what_the_analyst_receives(self):
        ask("Qual o prazo?", "Chega quando?"); read_all(); jobs()
        s = subject()
        self.assertEqual(([m["text"] for m in s["messages"]], s["record"], s["enabled"], s["allowed"]), (["Qual o prazo?", "Chega quando?"], {"groups": []}, "t", "t"))
        cluster(("Prazo", ["Qual o prazo?", "Chega quando?"])); jobs()
        s = subject()
        self.assertEqual([(m["role"], m["type"]) for m in s["messages"]], [("system", "COMPORTAMENTO"), ("user", "PERGUNTA"), ("user", "PERGUNTA")], "página sem palavra em comum não entra")
        self.assertIsNone(s["record"])
        answer("knowledge_draft"); ask("Chega em quanto tempo?"); read_all(); sql("UPDATE analysis_jobs SET consumed_at = now()"); jobs()
        self.assertEqual(subject()["record"], {"groups": [{"group_id": int(gid()), "label": "Prazo"}]})

    def test_known_groups_fit_the_request(self):
        sql(f"INSERT INTO question_groups (workspace_id, agent_id, label) SELECT '{WS}', 'AG', 'Assunto numero ' || i FROM generate_series(1, 60) i; INSERT INTO question_groups (workspace_id, agent_id, label) VALUES ('{WS}', 'AG', 'Sem perguntas de entrega');"
            f"UPDATE question_groups SET label = 'Prazo de entrega' WHERE label = 'Assunto numero 1';"
            f"WITH e AS (INSERT INTO inbound_events (workspace_id, event_type, dedupe_key, payload, status) SELECT '{WS}', 'onLackKnowLedge', 'g' || id, '{{}}', 'processed' FROM question_groups WHERE label <> 'Sem perguntas de entrega' RETURNING id, dedupe_key) "
            f"INSERT INTO unanswered_questions (workspace_id, agent_id, event_id, question, question_norm, asked_at, group_id) SELECT '{WS}', 'AG', id, 'x', 'x', now(), substr(dedupe_key, 2)::bigint FROM e")
        ask("Quando a entrega chega?")
        got = json.loads(sql(f"SELECT knowledge_groups('{WS}', 'AG', now())"))["groups"]
        self.assertEqual(len(got), 40)
        self.assertIn("Prazo de entrega", [g["label"] for g in got], "o parecido entra, mesmo sendo o mais antigo")
        self.assertNotIn("Sem perguntas de entrega", [g["label"] for g in got])

    # ---------- garantias do banco ----------
    def test_constraints(self):
        self.ready(); request()
        g = gid()
        for bad in (f"UPDATE question_groups SET status = 'resolved'", f"INSERT INTO question_groups (workspace_id, agent_id, label) VALUES ('{WS}', 'NAOEXISTE', 'x')",
                    f"INSERT INTO knowledge_suggestions (workspace_id, group_id, author, creates_training) VALUES ('{WS}', {g}, 'person', false)",
                    f"INSERT INTO knowledge_suggestions (workspace_id, group_id, author, created_by, creates_training) VALUES ('{WS}', {g}, 'person', 'Ana', true)",
                    f"INSERT INTO knowledge_suggestions (workspace_id, group_id, author, created_by) VALUES ('{OTHER}', {g}, 'person', 'Ana')",
                    f"INSERT INTO knowledge_suggestions (workspace_id, group_id, author, created_by, draft_text) VALUES ('{WS}', {g}, 'person', 'Ana', repeat('x', 1001))",
                    f"INSERT INTO knowledge_suggestions (workspace_id, group_id, author, created_by, draft_text, creates_training, action_id) SELECT '{WS}', {g}, 'person', 'Ana', '{MINE}', true, max(id) FROM external_actions",
                    f"INSERT INTO unanswered_questions (workspace_id, agent_id, event_id, asked_at, group_id) VALUES ('{OTHER}', 'AG', 1, now(), {g})"):
            with self.assertRaises(PgError, msg=bad):
                sql(bad)

    def test_hostile_text_is_only_text(self):
        bad = "'; DROP TABLE question_groups; -- {{ $json.x }} $1"
        ask(bad); save("agent:AG", [body("behavior", bad, bad)]); save(SITE, [body("https://site.exemplo/x", bad)])
        self.assertEqual(cluster((bad, [bad])), (1, 1, 1, 0, 0))
        g = sql("SELECT id FROM question_groups")
        self.assertEqual(decide((g, "text", bad, bad)), ([g], 1, 0))
        self.assertEqual(queue()[0]["draft_text"], bad)

    def test_y_volume(self):
        """50 agentes, 2.000 grupos, 40 mil perguntas e 400 trechos públicos: cada consulta em menos de 5 s (a planilha e a fila rodam a cada 30 minutos)."""
        sql(f"""INSERT INTO agents (workspace_id, agent_id, name, role) SELECT '{WS}', 'V' || i, 'Agente ' || i, 'analyzed' FROM generate_series(1, 50) i;
INSERT INTO question_groups (workspace_id, agent_id, label) SELECT '{WS}', 'V' || (1 + i % 50), 'Pergunta numero ' || i || ' sobre entrega' FROM generate_series(1, 2000) i;
WITH e AS (INSERT INTO inbound_events (workspace_id, event_type, dedupe_key, payload, status) SELECT '{WS}', 'onLackKnowLedge', 'v' || i, jsonb_build_object('assistantId', 'V' || (1 + i % 50), 'contextId', 'C' || i % 900, 'question', 'x'), 'processed' FROM generate_series(1, 40000) i RETURNING id)
INSERT INTO unanswered_questions (workspace_id, agent_id, event_id, question, question_norm, asked_at, group_id) SELECT g.workspace_id, g.agent_id, x.id, 'Como funciona o caso ' || x.n || '?', 'caso ' || x.n, now(), CASE WHEN x.n % 10 > 0 THEN g.id END
  FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM e) x JOIN (SELECT *, row_number() OVER (ORDER BY id) AS n FROM question_groups WHERE workspace_id = '{WS}') g ON g.n = 1 + x.n % 2000;
INSERT INTO knowledge_sources (workspace_id, origin, checked_at) SELECT '{WS}', 'agent:V' || i, now() + interval '1 second' FROM generate_series(1, 50) i UNION ALL SELECT '{WS}', '{SITE}', now();
INSERT INTO knowledge_texts (workspace_id, origin, ref, kind, title, body) SELECT '{WS}', '{SITE}', 'https://site.exemplo/p' || i, 'PAGINA', 'Pagina ' || i, repeat('entrega de pedidos numero ' || i || ' com prazo de dias ', 35) FROM generate_series(1, 400) i;
ANALYZE;""")
        g = sql("SELECT max(id) FROM question_groups")
        queries = {"contexto": f"SELECT * FROM knowledge_context('{WS}', {g})", "grupos": f"SELECT knowledge_groups('{WS}', 'V7', now())"}
        for name, params in {"questions-new": [""], "agents-due": [""], "sources-due": [""], "queue": [""], "to-request": [""], "results": [""], "sync": [""], "jobs": ["", "10"]}.items():
            query = (TRE / f"knowledge-{name}.sql").read_text(encoding="utf-8").strip().rstrip(";")
            queries[name] = (f"PREPARE v AS {query};", f"EXECUTE v({', '.join(lit(p) for p in params)})")
        for name, q in queries.items():
            before, run_it = q if isinstance(q, tuple) else ("", q)
            out = sql(f"{before} EXPLAIN (ANALYZE, TIMING OFF) {run_it};")
            ms = float(next(line for line in out.splitlines() if "Execution Time" in line).split(":")[1].split()[0])
            self.assertLess(ms, 5000, f"{name}: {ms} ms")
        self.assertEqual(len(queue()), 500)
        self.assertEqual(sql("SELECT string_agg(job_type || ':' || n, ' ' ORDER BY job_type) FROM (SELECT job_type, count(*) AS n FROM analysis_jobs GROUP BY 1) j"), "knowledge_cluster:5 knowledge_draft:450",
                         "5 agentes têm perguntas soltas; os outros 45 analisam 10 grupos cada")

    def test_z_down_and_up(self):
        self.ready(); request(); jobs()
        migrate = [sys.executable, "-I", str(REPO / "db" / "migrate.py")]
        steps = len([p for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql") and p.name >= "0019"])
        subprocess.run([*migrate, "down", "--steps", str(steps), "--db", TEST_DB], check=True, capture_output=True)
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs"), "0")
        self.assertEqual(sql("SELECT count(*) FROM pg_proc WHERE proname LIKE 'knowledge%'") + sql("SELECT count(*) FROM pg_tables WHERE tablename ~ 'knowledge|question'"), "00")
        self.assertEqual(sql("SELECT count(*) FROM external_actions"), "1", "os pedidos ficam")
        subprocess.run([*migrate, "up", "--db", TEST_DB], check=True, capture_output=True)
        self.assertEqual(new(WS) != [], True, "os avisos continuam lá: dá para registrar de novo")


if __name__ == "__main__":
    unittest.main()
