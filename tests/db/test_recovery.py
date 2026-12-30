"""Testes do recuperador (migração 0013, recovery-*.sql, action-expire/claim/finish.sql) com a lógica real de src/recovery.js (D-075).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_recovery_<pid>. Dados fictícios, sem envio.
As consultas e o código são os mesmos embutidos em GPTM | VENDEDOR | RECUPERADOR | SELECAO e no GPTM | CORE | ACAO | EXECUTOR.
Uso: python -I tests/db/test_recovery.py [RecoveryTest.test_...]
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

TEST_DB = f"gptm_intel_test_recovery_{os.getpid()}"  # um banco por processo: partes da suíte podem rodar ao mesmo tempo
WS, OTHER = "WSREC1", "WSREC2"
CORE, VEND = REPO / "workflows" / "core" / "sql", REPO / "workflows" / "vendedor" / "sql"
PLAN = ("const R=require('./workflows/vendedor/src/recovery.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>"
        "console.log(JSON.stringify(JSON.parse(t).map((x)=>R.recoveryPlan(x)))))")
JOBS = "attempt_id workspace_id job_status output rules shadow_mode chat_id chat_type messages record revoked"
TEXT = "Oi! Ficou alguma dúvida sobre o Agente Pro para a sua clínica?"
SEND = {"action": "send", "message": TEXT, "reason": "Parou depois do preço.", "confidence": 0.9, "evidence": [{"message_id": "C1-u", "quote": "vou pensar"}]}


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


def config(rules=None, sheet="planilha-ficticia-0001", tasks=None, shadow=False) -> str:
    return json.dumps({"shadow_mode": shadow, "analysis": {"tasks": {"recovery_draft": {"trigger": "stalled", "prompt_version": "v1"}} if tasks is None else tasks},
                       "alerts": {}, "crm": {}, "sheets": {"spreadsheet_id": sheet} if sheet else {},
                       "rules": {"intent": {"products": ["Agente Pro"]}, "recovery_draft": {"send_enabled": True, **(rules or {})}}}, ensure_ascii=False)


def set_config(ws=WS, **k):
    sql(f"UPDATE tenant_configs SET config = {lit(config(**k))}::jsonb WHERE workspace_id = '{ws}'")


def chat(cid="C1", days="4 days", score=80, stage="'negociando'", contact=True, company=None, ws=WS, kind="Z_API", extra="") -> str:
    """Conversa com oportunidade aberta, parada há `days`. company: há quanto tempo a empresa escreveu (padrão: logo antes do cliente)."""
    return (f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164) VALUES ('{ws}', 'K{cid}', 'Maria {cid}', '+5511900001234') ON CONFLICT DO NOTHING;"
            f"INSERT INTO chats (workspace_id, chat_id, contact_id, chat_type) VALUES ('{ws}', '{cid}', {repr('K' + cid) if contact else 'NULL'}, '{kind}');"
            f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES "
            f"('{ws}', '{cid}-e', '{cid}', 'assistant', 'TEXT', 'O Agente Pro sai por R$ 1.200 por mês.', now() - interval '{company or days}' - interval '1 minute', 'api'),"
            f"('{ws}', '{cid}-u', '{cid}', 'user', 'TEXT', 'vou pensar', now() - interval '{days}', 'api');"
            f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at, opened_at) "
            f"VALUES ('{ws}', '{cid}', {score}, {stage}, 1, now() - interval '{days}', now() - interval '{days}');{extra}")


def select(ws=WS, hour="0") -> int:
    return int(call(VEND / "recovery-select.sql", "stalled selected", ws, hour)[0]["selected"])


def chosen(ws=WS) -> list[str]:
    return sql(f"SELECT o.chat_id FROM recovery_attempts r JOIN opportunities o ON o.workspace_id = r.workspace_id AND o.id = r.opportunity_id WHERE r.workspace_id = '{ws}' AND r.status = 'drafting' ORDER BY r.id").split()


def draft(output=SEND, status="done", ws=WS):
    """O que o ANALISTA | EXECUTOR faria: responde todas as análises pendentes."""
    if status != "done":
        sql(f"UPDATE analysis_jobs SET status = '{status}', finished_at = now() WHERE workspace_id = '{ws}' AND status = 'pending'")
        return
    run_id = sql(f"INSERT INTO analyst_runs (workspace_id, task, prompt_version, analysis_workspace_id, analyst_agent_id, context_id, attempt, success, valid, output) "
                 f"VALUES ('{ws}', 'recovery_draft', 'v1', '{ws}', 'AG', gen_random_uuid()::text, 1, true, true, {lit(output)}::jsonb) RETURNING id").splitlines()[0]
    sql(f"UPDATE analysis_jobs SET status = 'done', result_run_id = {run_id}, finished_at = now() WHERE workspace_id = '{ws}' AND status = 'pending'")


def evaluate(ws=WS) -> list[dict]:
    rows = call(VEND / "recovery-jobs.sql", JOBS, ws, "50")
    for r in rows:
        for k in ("output", "rules", "shadow_mode", "messages", "record", "revoked"):
            r[k] = json.loads(r[k]) if r[k] else None
    p = subprocess.run(["node", "-e", PLAN], input=json.dumps(rows, ensure_ascii=False), capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True)
    return [apply_plan(r["attempt_id"], plan, ws) for r, plan in zip(rows, json.loads(p.stdout))]


def apply_plan(attempt, plan, ws=WS) -> dict:
    return call(VEND / "recovery-apply.sql", "evaluated proposed opted_out status", ws, str(attempt), plan)[0]


def cancel(ws=WS) -> list[int]:
    return [int(v) for v in call(VEND / "recovery-cancel.sql", "drafts jobs messages", ws)[0].values()]


def propose() -> str:
    """Até a mensagem na fila de aprovação. Devolve o ID da ação."""
    assert select() == 1
    draft()
    assert evaluate()[0]["status"] == "proposed"
    return sql("SELECT max(id) FROM external_actions")


def action(aid) -> str:
    return sql(f"SELECT status || ':' || coalesce(error, '-') FROM external_actions WHERE id = {aid}")


def says(text="voltei", chat_id="C1", ago="0 seconds", ws=WS):
    sql(f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) VALUES ('{ws}', gen_random_uuid()::text, '{chat_id}', 'user', 'TEXT', {lit(text)}, now() - interval '{ago}', 'api')")


def decide(*items, ws=WS) -> list[str]:
    return json.loads(call(VEND / "recovery-decide.sql", "workspace_id applied blocked released", ws, [{"id": i, "decision": d, "by": b} for i, d, b in items])[0]["applied"])


def queue(ws=WS) -> list[dict]:
    return json.loads(call(VEND / "recovery-queue.sql", "workspace_id has_sheet attempts", ws)[0]["attempts"])


def expire() -> dict:
    return call(CORE / "action-expire.sql", "uncertain requeued expired problems cancelled", WS)[0]


class RecoveryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        cls.migrate("up")

    @staticmethod
    def migrate(*args):
        r = subprocess.run([sys.executable, "-I", str(REPO / "db/migrate.py"), *args, "--db", TEST_DB], cwd=REPO, capture_output=True, text=True)
        assert r.returncode == 0, r.stderr

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE recovery_attempts, contact_opt_outs, external_actions, opportunities, analysis_jobs, analyst_runs, messages, identity_links, chats, contacts, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio'); INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, {lit(config())}, 'teste');" for w in (WS, OTHER)))

    def test_select_only_what_is_really_stalled(self):
        sql(chat("OK1") + chat("OK2", days="3 days 1 minute", score=50) + chat("OK3", days="29 days 23 hours")
            + chat("RECENTE", days="2 days 23 hours") + chat("ANTIGA", days="30 days 1 hour") + chat("NOTA", score=49) + chat("SEMETAPA", stage="NULL")
            + chat("EMPRESA", company="1 day") + chat("GANHA", extra=f"UPDATE opportunities SET status = 'won', closed_at = now(), closed_by = 'Ana' WHERE chat_id = 'GANHA';")
            + chat("NOTAVELHA", extra="UPDATE opportunities SET last_customer_message_at = now() - interval '5 days' WHERE chat_id = 'NOTAVELHA';")
            + chat("SINTETICA", extra="UPDATE chats SET is_synthetic = true WHERE chat_id = 'SINTETICA';") + chat("OUTRO", ws=OTHER))
        self.assertEqual(select(), 3)
        self.assertEqual(sorted(chosen()), ["OK1", "OK2", "OK3"])
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs WHERE job_type = 'recovery_draft' AND status = 'pending' AND subject_type = 'chat'"), "3")
        self.assertEqual(select(), 0, "a segunda rodada não repete")
        self.assertEqual(sql(f"SELECT count(*) FROM recovery_attempts WHERE workspace_id = '{OTHER}'"), "0", "o outro cliente não foi tocado")

    def test_select_needs_task_sheet_active_client_and_hour(self):
        sql(chat())
        for k in ({"tasks": {}}, {"tasks": {"recovery_draft": {"enabled": False}}}, {"tasks": {"recovery_draft": "v1"}}, {"sheet": None}, {"sheet": ""}):
            set_config(**k)
            self.assertEqual(select(), 0, k)
        set_config()
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertEqual(select(), 0, "pausado")
        sql(f"UPDATE tenants SET status = 'active' WHERE workspace_id = '{WS}'")
        self.assertEqual(select(hour="24"), 0, "antes da hora do lote")
        self.assertEqual(select(hour=sql("SELECT extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo')::int")), 1)

    def test_one_conversation_per_person(self):
        link = lambda *c: "".join(f"INSERT INTO identity_links (workspace_id, contact_id, person_id, method, linked_by) VALUES ('{WS}', 'K{x}', '00000000-0000-0000-0000-000000000001', 'exact_phone', 'auto');" for x in c)
        sql(chat("A", score=60) + chat("B", score=90) + chat("C", contact=False) + link("A", "B"))
        self.assertEqual(select(), 2)
        self.assertEqual(sorted(chosen()), ["B", "C"], "a de maior nota representa a pessoa")
        self.assertEqual(select(), 0, "a outra conversa espera")
        sql("TRUNCATE recovery_attempts, analysis_jobs CASCADE")
        says(chat_id="A")
        self.assertEqual((select(), chosen()), (1, ["C"]), "a pessoa está falando em outra conversa")
        sql(f"TRUNCATE recovery_attempts, analysis_jobs CASCADE; DELETE FROM messages WHERE sent_at > now() - interval '1 hour';"
            f"INSERT INTO contact_opt_outs (workspace_id, chat_id, source, created_by) VALUES ('{WS}', 'A', 'human', 'Ana'), ('{WS}', 'C', 'human', 'Ana')")
        self.assertEqual(select(), 0, "não contatar vale para todas as conversas da pessoa")

    def test_daily_limit_and_config_limits(self):
        sql("".join(chat(f"D{i}", score=50 + i) for i in range(6)))
        set_config(rules={"daily_limit": 2})
        self.assertEqual((select(), chosen()), (2, ["D5", "D4"]))
        self.assertEqual(select(), 0, "o limite é por dia, não por rodada")
        sql("UPDATE recovery_attempts SET created_at = now() - interval '1 day'")
        self.assertEqual(select(), 2, "no dia seguinte, mais duas")
        sql("TRUNCATE recovery_attempts, analysis_jobs CASCADE")
        set_config(rules={"daily_limit": "2", "min_score": None, "stall_days": 0, "max_attempts": -1, "max_days": 1e9, "interval_days": {}})
        self.assertEqual(select(), 6, "valor inválido usa o padrão; fora da faixa, o limite")
        sql("TRUNCATE recovery_attempts, analysis_jobs CASCADE")
        set_config(rules={"daily_limit": 0})
        self.assertEqual(select(), 0)

    def test_attempts_and_intervals(self):
        """Uma conversa por caso, cada uma com o seu histórico (idade em dias): quais entram de novo na mesma rodada."""
        cases = [("drafting", 20, None, 0), ("proposed", 20, "pending_approval", 0), ("proposed", 20, "approved", 0), ("proposed", 20, "sending", 0),
                 ("proposed", 6.9, "executed", 0), ("proposed", 7.1, "executed", 1), ("proposed", 6.9, "uncertain", 0), ("proposed", 7.1, "rejected", 1), ("proposed", 6.9, "rejected", 0), ("proposed", 6.9, "failed", 0),
                 ("proposed", 6.9, "expired", 0), ("proposed", 7.1, "expired", 1), ("proposed", 1, "cancelled", 1), ("cancelled", 1, None, 1),
                 ("manual", 6.9, None, 0), ("shadow", 7.1, None, 1), ("waiting", 2.9, None, 0), ("waiting", 3.1, None, 1), ("failed", 2.9, None, 0), ("failed", 3.1, None, 1), ("stopped", 6.9, None, 0),
                 ("proposed", [16, 8], "executed", 0), ("proposed", [16, 8], "uncertain", 0), ("shadow", [16, 8], None, 0), ("proposed", [20, 16, 8], "expired", 1), ("waiting", [16, 12, 8], None, 1)]
        setup = ""
        for i, (status, days, act, _) in enumerate(cases):
            setup += chat(f"T{i}", days="25 days")
            for d in (days if isinstance(days, list) else [days]):
                key, ok = f"T{i}-{d}", act not in ("pending_approval", "expired", "cancelled")
                if act:
                    setup += (f"INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, requires_approval, status, approved_by, approved_at, executed_at, expires_at) "
                              f"VALUES ('{WS}', 'send_message', 't', '{key}', '{{\"method\":1,\"path\":1,\"body\":1}}', repeat('a', 64), true, '{act}', {repr('Ana') if ok else 'NULL'}, {'now()' if ok else 'NULL'}, "
                              f"{f"now() - interval '{d} days'" if act == 'executed' else 'NULL'}, now() + interval '1 day');")
                setup += (f"INSERT INTO recovery_attempts (workspace_id, opportunity_id, job_id, status, message, action_id, baseline_at, created_at) SELECT '{WS}', o.id, 1, '{status}', 'texto', "
                          f"(SELECT id FROM external_actions WHERE idempotency_key = '{key}'), now(), now() - interval '{d} days' FROM opportunities o WHERE o.chat_id = 'T{i}';")
        sql(setup)
        set_config(rules={"daily_limit": 100})
        select()
        picked = set(sql("SELECT o.chat_id FROM analysis_jobs j JOIN opportunities o ON o.chat_id = j.subject_id").split())
        for i, case in enumerate(cases):
            with self.subTest(case=case):
                self.assertEqual(int(f"T{i}" in picked), case[3])
        sql("DELETE FROM recovery_attempts WHERE status = 'drafting'; TRUNCATE analysis_jobs CASCADE")
        set_config(rules={"max_attempts": 3, "daily_limit": 100})
        select()
        self.assertIn("T21", chosen(), "o limite é do cliente: com 3, a terceira sai")

    def test_draft_becomes_one_guarded_request(self):
        sql(chat())
        self.assertEqual(select(), 1)
        self.assertEqual(evaluate(), [], "a IA ainda não respondeu")
        draft()
        self.assertEqual([(r["status"], r["proposed"]) for r in evaluate()], [("proposed", "1")])
        self.assertEqual(sql("SELECT status || ':' || requires_approval || ':' || coalesce(approved_by, '-') || ':' || (payload->>'path') || ':' || (payload->'body'->>'message') || ':' || source FROM external_actions"),
                         f"pending_approval:true:-:/v2/chat/C1/send-message:{TEXT}:vendedor:recuperador")
        self.assertEqual(sql("SELECT a.cancel_if_customer_after = m.sent_at AND a.payload_hash = encode(sha256(convert_to(a.payload::text, 'UTF8')), 'hex') AND a.expires_at BETWEEN now() + interval '71 hours' AND now() + interval '73 hours' "
                             "FROM external_actions a, messages m WHERE m.message_id = 'C1-u'"), "t")
        self.assertEqual(evaluate(), [], "a mesma resposta não gera outro pedido")
        self.assertEqual(apply_plan(sql("SELECT id FROM recovery_attempts"), {"status": "shadow", "reason": "x", "message": "y"})["evaluated"], "0", "já avaliada: não muda")
        self.assertEqual(sql("SELECT count(*) FROM external_actions"), "1")
        self.assertEqual(sql("SELECT consumed_at IS NOT NULL FROM analysis_jobs"), "t")

    def test_other_outcomes_never_create_a_request(self):
        for output, status, k, want in [(SEND, "done", {"shadow": True}, "shadow"), (SEND, "done", {"rules": {"send_enabled": False}}, "shadow"), (SEND, "done", {"rules": {"channel_types": []}}, "manual"),
                                        ({**SEND, "action": "wait", "message": None}, "done", {}, "waiting"), ({**SEND, "message": "Oi! Agora sai por R$ 99 por mês, fechamos?"}, "done", {}, "failed"), (None, "failed", {}, "failed"), (None, "skipped", {}, "failed")]:
            with self.subTest(want=want, status=status):
                self.setUp()
                sql(chat())
                set_config(**k)
                self.assertEqual(select(), 1)
                draft(output, status)
                self.assertEqual([r["status"] for r in evaluate()], [want])
                self.assertEqual(sql("SELECT count(*) FROM external_actions"), "0")
        self.setUp()
        sql(chat())
        select()
        sql("DELETE FROM analysis_jobs")
        self.assertEqual([r["status"] for r in evaluate()], ["failed"], "análise que sumiu não trava a retomada")

    def test_transient_failure_waits_for_the_new_analysis(self):
        """A fila fecha a análise como 'skipped' e cria outra (analysis-finish.sql): a retomada espera a resposta da nova."""
        def fail(outcome="retry"):
            sql("UPDATE analysis_jobs SET status = 'running', attempts = attempts + 1 WHERE status = 'pending'")
            job = sql("SELECT id FROM analysis_jobs WHERE status = 'running'")
            call(CORE / "analysis-finish.sql", "runs done retry failed skipped failed_jobs requeued", [], [{"job_id": int(job), "outcome": outcome, "error": "HTTP 503", "valid_context_id": None}], "5")
        sql(chat())
        select()
        fail()
        self.assertEqual((evaluate(), sql("SELECT status FROM recovery_attempts")), ([], "drafting"), "a nova tentativa ainda vai responder")
        draft()
        self.assertEqual([r["status"] for r in evaluate()], ["proposed"])
        self.assertEqual(sql("SELECT count(*) FROM analysis_jobs WHERE status = 'done' AND consumed_at IS NULL"), "0")
        self.setUp()
        sql(chat())
        select()
        fail()
        says()
        self.assertEqual(cancel(), [1, 1, 0], "cancelar alcança a análise nova, que ainda não gastou crédito")
        self.setUp()
        sql(chat())
        select()
        fail()
        fail("failed")
        self.assertEqual([r["status"] for r in evaluate()], ["failed"], "sem mais tentativas")

    def test_customer_asked_to_stop(self):
        sql(chat())
        select()
        sql("UPDATE messages SET text = 'não me mande mais mensagem' WHERE message_id = 'C1-u'")
        draft()
        self.assertEqual([(r["status"], r["opted_out"], r["proposed"]) for r in evaluate()], [("stopped", "1", "0")], "a regra vale mais que a IA")
        self.assertEqual(sql("SELECT source || ':' || created_by || ':' || evidence_message_id FROM contact_opt_outs"), "customer:rule:C1-u")
        sql("UPDATE recovery_attempts SET created_at = now() - interval '8 days'")
        self.assertEqual(select(), 0, "não volta enquanto o bloqueio valer")
        self.assertEqual(decide((sql("SELECT id FROM recovery_attempts"), "release", "Ana")), [sql("SELECT id FROM recovery_attempts")])
        self.assertEqual(sql("SELECT revoked_by || ':' || (revoked_at IS NOT NULL) FROM contact_opt_outs"), "Ana:true", "quem liberou fica registrado")
        self.assertEqual(select(), 1)
        draft()
        self.assertEqual([r["status"] for r in evaluate()], ["proposed"], "mensagem já liberada não bloqueia de novo")

    def test_customer_reply_cancels_before_and_after_approval(self):
        sql(chat())
        select()
        says()
        self.assertEqual(cancel(), [1, 1, 0])
        self.assertEqual(sql("SELECT r.status || ':' || r.reason || ':' || j.status FROM recovery_attempts r, analysis_jobs j"), "cancelled:customer_replied:skipped", "análise que não começou não gasta crédito")
        for before in ("pending_approval", "approved"):
            with self.subTest(before=before):
                self.setUp()
                sql(chat())
                aid = propose()
                if before == "approved":
                    sql(f"UPDATE external_actions SET status = 'approved', approved_by = 'Ana', approved_at = now() WHERE id = {aid}")
                self.assertEqual(expire()["cancelled"], "0")
                says(ago="3 days 23 hours 59 minutes 30 seconds")
                self.assertEqual(expire()["cancelled"], "0", "a mesma mensagem com hora um pouco diferente não é resposta")
                says()
                self.assertEqual(expire()["cancelled"], "1")
                self.assertEqual(action(aid), "cancelled:customer_replied")
                self.assertEqual(call(CORE / "action-claim.sql", "id ws type source token after chat", "5", WS), [], "nada para enviar")

    def test_closed_or_blocked_cancels_the_request(self):
        sql(chat())
        aid = propose()
        sql("UPDATE opportunities SET status = 'won', closed_at = now(), closed_by = 'Ana'")
        self.assertEqual(cancel(), [0, 0, 1])
        self.assertEqual(action(aid), "cancelled:opportunity_closed")
        self.setUp()
        sql(chat())
        aid = propose()
        rid = sql("SELECT id FROM recovery_attempts")
        self.assertEqual(decide((rid, "block", " Ana ")), [rid])
        sql(f"UPDATE external_actions SET status = 'approved', approved_by = 'Bia', approved_at = now() WHERE id = {aid}")
        self.assertEqual(expire()["cancelled"], "1", "o executor barra mesmo que alguém tenha aprovado")
        self.assertEqual(action(aid), "cancelled:opted_out")
        self.setUp()
        sql(chat())
        aid = propose()
        sql(f"UPDATE external_actions SET status = 'sending', approved_by = 'Bia', approved_at = now(), locked_until = now() + interval '5 minutes' WHERE id = {aid}; UPDATE opportunities SET status = 'lost', closed_at = now(), closed_by = 'Ana'")
        self.assertEqual((cancel(), action(aid)), ([0, 0, 0], "sending:-"), "envio em andamento não é mexido")

    def test_executor_claim_and_finish(self):
        sql(chat())
        aid = propose()
        sql(f"UPDATE external_actions SET status = 'approved', approved_by = 'Ana', approved_at = now() WHERE id = {aid}")
        got = call(CORE / "action-claim.sql", "id ws type source token after chat", "5", WS)[0]
        self.assertEqual((got["id"], got["chat"], bool(got["after"])), (aid, "C1", True))
        done = lambda outcome: call(CORE / "action-finish.sql", "closed executed failed uncertain not_recorded problems cancelled", [{"action_id": int(aid), "outcome": outcome, "result": None, "error": "customer_replied"}])[0]
        r = done("cancelled")
        self.assertEqual((r["closed"], r["cancelled"], r["not_recorded"], action(aid)), ("1", "1", "0", "cancelled:customer_replied"))
        self.assertEqual(done("executed")["not_recorded"], "1", "cancelada não vira enviada")
        sql(f"UPDATE external_actions SET status = 'sending', locked_until = now() + interval '5 minutes' WHERE id = {aid}")
        self.assertEqual((done("cancelled")["not_recorded"], action(aid).split(":")[0]), ("1", "sending"), "envio que já começou não pode virar cancelado")

    def test_message_without_guard_is_untouched(self):
        sql(chat())
        sql(f"INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, requires_approval, status, expires_at) "
            f"VALUES ('{WS}', 'send_message', 't', 'k', '{{\"method\":\"POST\",\"path\":\"/v2/chat/C1/send-message\",\"body\":{{}}}}', repeat('a', 64), true, 'pending_approval', now() + interval '1 day')")
        says()
        self.assertEqual(expire()["cancelled"], "0")
        with self.assertRaises(PgError):
            sql(f"INSERT INTO external_actions (workspace_id, action_type, source, idempotency_key, payload, payload_hash, requires_approval, status, expires_at, cancel_if_customer_after) "
                f"VALUES ('{WS}', 'alert', 't', 'k2', '{{\"method\":1,\"path\":1,\"body\":1}}', repeat('a', 64), false, 'suppressed', now(), now())")

    def test_people_decisions(self):
        sql(chat("A") + chat("B") + chat("A", ws=OTHER)
            + "".join(f"INSERT INTO identity_links (workspace_id, contact_id, person_id, method, linked_by) VALUES ('{WS}', 'K{x}', '00000000-0000-0000-0000-000000000001', 'exact_phone', 'auto');" for x in "AB"))
        select()
        rid = sql("SELECT id FROM recovery_attempts")
        self.assertEqual(decide((rid, "block", "")), [], "sem responsável")
        self.assertEqual(decide((rid, "delete", "Ana")), [])
        self.assertEqual(decide((rid, "block", "Ana"), ws=OTHER), [], "retomada de outro cliente")
        self.assertEqual(decide((rid, "block", "Ana")), [rid])
        self.assertEqual(decide((rid, "block", "Ana")), [rid], "repetir não duplica")
        self.assertEqual(sql("SELECT count(*) FROM contact_opt_outs"), "1")
        self.assertEqual(queue()[0]["opt_out"]["by"], "Ana")
        other = "A" if chosen() == ["B"] else "B"
        sql(f"INSERT INTO contact_opt_outs (workspace_id, chat_id, source, created_by) VALUES ('{WS}', '{other}', 'human', 'Bia')")
        decide((rid, "release", "Caio"))
        self.assertEqual(sql("SELECT count(*) FROM contact_opt_outs WHERE revoked_by = 'Caio'"), "2", "liberar vale para a pessoa inteira")
        self.assertIsNone(queue()[0]["opt_out"])

    def test_queue_for_the_sheet(self):
        sql(chat(days="25 days"))
        for d, status in ((16, "shadow"), (14, "cancelled"), (12, "waiting"), (8, "shadow"), (31, "manual")):
            sql(f"INSERT INTO recovery_attempts (workspace_id, opportunity_id, job_id, status, message, baseline_at, created_at) SELECT '{WS}', id, 1, '{status}', 'texto', now(), now() - interval '{d} days' FROM opportunities")
        self.assertEqual([(x["status"], x["number"], x["max_attempts"]) for x in queue()], [("shadow", 1, 2), ("cancelled", 2, 2), ("waiting", 2, 2), ("shadow", 2, 2)], "a de mais de 30 dias sai da planilha")
        self.assertEqual(queue()[0]["contact"], {"name": "Maria C1", "tail": "1234", "channels": ["Z_API"]}, "só o final do telefone")
        self.assertEqual(queue(OTHER), [])

    def test_analyst_receives_products_and_record(self):
        sql(chat())
        sql(f"INSERT INTO commercial_fields (workspace_id, opportunity_id, field, value, source, updated_by) SELECT workspace_id, id, 'budget', 'até 1200', 'human', 'Ana' FROM opportunities")
        select()
        job = json.loads(sql("SELECT json_agg(json_build_object('job_id', id, 'workspace_id', workspace_id, 'job_type', job_type, 'subject_type', subject_type, 'subject_id', subject_id)) FROM analysis_jobs"))
        row = call(CORE / "analysis-subjects.sql", "job_id aws agent model prompt enabled allowed messages rules record", job, "60")[0]
        self.assertEqual((row["prompt"], row["enabled"], json.loads(row["record"])), ("v1", "t", {"budget": "até 1200"}))
        self.assertEqual(json.loads(row["rules"])["products"], ["Agente Pro"])
        self.assertEqual([m["role"] for m in json.loads(row["messages"])], ["assistant", "user"])

    def test_two_rounds_at_once_pick_once(self):
        sql("".join(chat(f"P{i}") for i in range(5)))
        def one(_):
            try:
                return select()
            except PgError:
                return 0  # perdeu a corrida: a rodada inteira é desfeita e a próxima refaz
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            list(pool.map(one, range(3)))
        select()
        self.assertEqual(sql("SELECT count(*) || ':' || count(DISTINCT opportunity_id) || ':' || (SELECT count(*) FROM analysis_jobs) FROM recovery_attempts"), "5:5:5")

    def test_migration_down_and_up_and_constraints(self):
        sql(chat())
        propose()
        for bad in ("UPDATE recovery_attempts SET action_id = NULL", "UPDATE recovery_attempts SET status = 'manual'", "UPDATE recovery_attempts SET message = NULL", "UPDATE recovery_attempts SET status = 'sent'",
                    f"INSERT INTO contact_opt_outs (workspace_id, chat_id, source, created_by) VALUES ('{WS}', 'C1', 'customer', 'ai')",
                    f"INSERT INTO contact_opt_outs (workspace_id, chat_id, source, created_by, revoked_at) VALUES ('{WS}', 'C1', 'human', 'Ana', now())"):
            with self.subTest(bad=bad), self.assertRaises(PgError):
                sql(bad)
        sql(f"INSERT INTO contact_opt_outs (workspace_id, chat_id, source, created_by) VALUES ('{WS}', 'C1', 'human', 'Ana'); UPDATE chats SET chat_id = 'anon-1' WHERE workspace_id = '{WS}'")
        self.assertEqual(sql("SELECT x.chat_id || ':' || o.chat_id FROM contact_opt_outs x, opportunities o"), "anon-1:anon-1", "a troca do ID do chat (D-064) leva o pedido junto")
        sql("UPDATE external_actions SET status = 'cancelled'")
        later = len([p for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql") and p.name >= "0013"])
        self.migrate("down", "--steps", str(later))
        self.assertEqual(sql("SELECT status || ':' || (to_regclass('recovery_attempts') IS NULL) || ':' || (to_regclass('chat_people') IS NULL) FROM external_actions"), "expired:true:true")
        self.migrate("up")
        self.assertEqual(sql("SELECT count(*) FROM recovery_attempts"), "0")

    def test_volume(self):
        sql(f"INSERT INTO contacts (workspace_id, contact_id) SELECT '{WS}', 'K' || g FROM generate_series(1, 5000) g;"
            f"INSERT INTO chats (workspace_id, chat_id, contact_id, chat_type) SELECT '{WS}', 'V' || g, 'K' || g, 'Z_API' FROM generate_series(1, 5000) g;"
            f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, text, sent_at, source) SELECT '{WS}', g || '-' || k, 'V' || g, CASE WHEN k % 2 = 0 THEN 'user' ELSE 'assistant' END, 'TEXT', 'oi', now() - interval '4 days' - k * interval '1 minute', 'api' FROM generate_series(1, 5000) g, generate_series(0, 9) k;"
            f"INSERT INTO opportunities (workspace_id, chat_id, score, stage, analyst_run_id, last_customer_message_at) SELECT '{WS}', 'V' || g, 50 + g % 50, 'pronto', g, now() - interval '4 days' FROM generate_series(1, 5000) g;"
            f"INSERT INTO recovery_attempts (workspace_id, opportunity_id, job_id, status, message, baseline_at, created_at) SELECT workspace_id, id, 1, 'shadow', 'texto', now(), now() - interval '2 days' FROM opportunities WHERE id % 2 = 0; ANALYZE;")
        ms = float(sql(f"\\timing on\n" + "PREPARE s AS " + (VEND / "recovery-select.sql").read_text(encoding="utf-8").strip().rstrip(";") + f";\nEXECUTE s('{WS}', 0);").split("Time:")[-1].split()[0].replace(",", "."))
        self.assertEqual(len(chosen()), 10)
        self.assertLess(ms, 5000)
        self.assertEqual(len(queue()), 300)
        print(f"  seleção em 5.000 conversas: {ms:.0f} ms", file=sys.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
