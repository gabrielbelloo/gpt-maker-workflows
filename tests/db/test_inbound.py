"""Testes da migração 0003_inbound_events e das consultas SQL de ingestão e normalização de webhooks.

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_inbound.
As consultas são as mesmas embutidas nos workflows, executadas com PREPARE/EXECUTE. Dados fictícios.
Uso: python -I tests/db/test_inbound.py
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import psql  # noqa: E402

TEST_DB = "gptm_intel_test_inbound"
WS, OTHER_WS = "WSWEBHOOKTESTE", "WSWEBHOOKOUTRO"
AG, OTHER_AG = "AGWEBHOOKTESTE00000000000000000A", "AGWEBHOOKOUTRO00000000000000000B"
SECRET, OTHER_SECRET = "segredo-de-teste-ficticio-0123456789abcdef", "outro-segredo-ficticio-0123456789abcdef00"
SQL_DIR = REPO / "workflows" / "core" / "sql"
FX = REPO / "tests" / "fixtures" / "webhooks"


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


def call(name: str, *params) -> list[list[str]]:
    query = (SQL_DIR / name).read_text(encoding="utf-8").strip().rstrip(";")
    args = f"({', '.join(lit(p) for p in params)})" if params else ""
    out = sql(f"PREPARE s AS {query};\nEXECUTE s{args};\nDEALLOCATE s;")
    return [line.split("|") for line in out.splitlines() if line]


def fx(name: str) -> dict:
    return json.loads((FX / name).read_text(encoding="utf-8"))


def node_json(script: str, *args: str):
    """Executa a lógica real de workflows/core/src/webhook.js (mesmo código dos Code nodes)."""
    out = subprocess.run(["node", "-e", script, *args], cwd=REPO, capture_output=True, text=True, encoding="utf-8")
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


PREPARE_JS = """
const w = require('./workflows/core/src/webhook.js');
const [secret, event, body] = process.argv.slice(1);
console.log(JSON.stringify(w.prepareInbound({ secret, event, body: JSON.parse(body), headers: { 'user-agent': 'teste' } })));
"""
NORMALIZE_JS = """
const w = require('./workflows/core/src/webhook.js');
console.log(JSON.stringify(w.perEvent(JSON.parse(process.argv[1]))));
"""


class InboundTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        result = run("db/migrate.py", "up")
        assert result.returncode == 0, result.stderr
        h = lambda s: hashlib.sha256(s.encode()).hexdigest()  # noqa: E731
        sql(f"""INSERT INTO tenants (workspace_id, name, webhook_secret_hash) VALUES
                  ('{WS}', 'Cliente ficticio', '{h(SECRET)}'), ('{OTHER_WS}', 'Outro ficticio', '{h(OTHER_SECRET)}');
                INSERT INTO agents (workspace_id, agent_id, name) VALUES ('{WS}', '{AG}', 'Agente'), ('{OTHER_WS}', '{OTHER_AG}', 'Outro');
                INSERT INTO chats (workspace_id, chat_id, context_id, agent_id, last_message_at)
                  VALUES ('{WS}', 'public-api-{AG}-CTX-FX-001', 'CTX-FX-001', '{AG}', now());""")

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def ingest(self, event: str, body, secret: str = SECRET):
        p = node_json(PREPARE_JS, secret, event, json.dumps(body))
        self.assertTrue(p["ok"], p)
        rows = call("ingest-register.sql", p["secret"], p["event"], p["payload"], p["headers"], p["agent_id"] or "",
                    p["native_key"] or "", p["workspace_hint"] or "", p["contract_error"] or "")
        return rows[0] if rows else None

    def normalize(self, limit: int = 100):
        claimed = call("normalize-claim.sql", str(limit))
        events = [{"id": int(r[0]), "workspace_id": r[1], "event_type": r[2], "payload": json.loads(r[3]), "received_at": r[4]}
                  for r in claimed]
        totals = [0] * 6
        for item in node_json(NORMALIZE_JS, json.dumps(events)):
            row = call("normalize-apply.sql", item["messages"], item["interaction_events"], item["interactions"],
                       item["processed"], item["failed"], str(item["event_id"]))[0]
            self.assertEqual(row[0], str(item["event_id"]))
            totals = [a + int(b) for a, b in zip(totals, row[1:])]
        return len(claimed), [str(x) for x in totals]

    def test_01_migration_down_and_up(self):
        ups = [p.name for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql")]
        steps = len(ups)
        later = len([n for n in ups if n >= "0003"])  # reverte 0003 e as que vierem depois
        self.assertEqual(run("db/migrate.py", "down", "--steps", str(later)).returncode, 0)
        self.assertEqual(sql("SELECT to_regclass('inbound_events') IS NULL"), "t")
        self.assertEqual(run("db/migrate.py", "up").returncode, 0)
        self.assertEqual(sql("SELECT count(*) FROM schema_migrations"), str(steps))
        # Dados do setUpClass sobrevivem (tabelas de 0001/0002 não mexidas).
        self.assertEqual(sql(f"SELECT count(*) FROM agents WHERE workspace_id IN ('{WS}', '{OTHER_WS}')"), "2")

    def test_02_secret_resolves_tenant_and_rejects_foreign_agent(self):
        self.assertIsNone(self.ingest("onNewMessage", fx("onNewMessage/001.json"), secret="segredo-que-nao-existe-0123456789abcdef"))
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{OTHER_WS}'")
        self.assertIsNone(self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), assistantId=OTHER_AG), secret=OTHER_SECRET),
                          "cliente pausado não recebe")
        sql(f"UPDATE tenants SET status = 'active' WHERE workspace_id = '{OTHER_WS}'")
        # Agente de outro cliente com o segredo deste cliente.
        row = self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), assistantId=OTHER_AG, messageId="MSG-X"))
        self.assertEqual(row[1:4], [WS, "rejected", "agent_not_registered"])
        row = self.ingest("onFinishInteraction", dict(fx("onFinishInteraction/001.json"), workspaceId=OTHER_WS, interactionId="INT-X"))
        self.assertEqual(row[1:4], [WS, "rejected", "workspace_mismatch"])
        row = self.ingest("onNewMessage", {"messageId": "MSG-Y", "contextId": "C"})
        self.assertEqual(row[2:4], ["rejected", "agent_missing"])
        self.assertEqual(sql(f"SELECT count(*) FROM inbound_events WHERE workspace_id = '{OTHER_WS}'"), "0")

    def test_03_duplicates_out_of_order_and_reprocessing(self):
        first = self.ingest("onNewMessage", fx("onNewMessage/001.json"))
        self.assertEqual(first[1:5], [WS, "pending", "", "f"])
        again = self.ingest("onNewMessage", fx("onNewMessage/001.json"))
        self.assertEqual([again[0], again[4]], [first[0], "t"])
        self.assertEqual(sql(f"SELECT duplicates FROM inbound_events WHERE id = {first[0]}"), "1")
        # Sem ID nativo: deduplicado pelo hash do corpo.
        t1 = self.ingest("onTransfer", fx("onTransfer/001.json"))
        t2 = self.ingest("onTransfer", fx("onTransfer/001.json"))
        self.assertEqual(t1[0], t2[0])
        # Fora de ordem: fim chega antes do início.
        for event in ("onFinishInteraction", "onStartInteraction", "onFirstInteraction", "onLackKnowLedge"):
            self.assertEqual(self.ingest(event, fx(f"{event}/001.json"))[2], "pending")
        self.ingest("onNewMessage", fx("onNewMessage/002.json"))
        self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), messageId="MSG-FX-404", contextId="CTX-FX-404"))
        self.ingest("onStartInteraction", {"agentId": AG, "contextId": "CTX"})  # sem interactionId

        claimed, res = self.normalize()
        self.assertEqual(claimed, 9)
        # messages, interaction_events, interactions (upserts por evento), processed, waiting, failed
        self.assertEqual(res, ["2", "4", "3", "7", "1", "1"])
        self.assertEqual(sql("SELECT count(*) FROM interactions WHERE interaction_id = 'INT-FX-001'"), "1")
        self.assertEqual(sql(f"SELECT status, resolved_at IS NOT NULL, category_name, protocol FROM interactions WHERE interaction_id = 'INT-FX-001'"),
                         "RESOLVED|t|Vendas|1001")
        self.assertEqual(sql("SELECT from_ad, referral->>'source_id', source, chat_id FROM messages WHERE message_id = 'MSG-FX-001'"),
                         f"t|AD-FX-1|webhook|public-api-{AG}-CTX-FX-001")
        self.assertEqual(sql("SELECT status, error, next_attempt_at > now() FROM inbound_events WHERE payload->>'messageId' = 'MSG-FX-404'"),
                         "retry|chat_unresolved|t")
        self.assertEqual(sql("SELECT status, error FROM inbound_events WHERE event_type = 'onStartInteraction' AND payload->>'interactionId' IS NULL"),
                         "failed|interaction_id_missing")
        self.assertEqual(sql("SELECT count(*) FROM interaction_events WHERE details::text LIKE '%5511900000000%' OR details::text LIKE '%Ficticio%'"), "0")
        # Nada mais na fila (o que espera ainda não venceu).
        self.assertEqual(self.normalize()[0], 0)

        # Reprocessamento: devolver tudo à fila não duplica nada e não desfaz o fim do atendimento.
        sql(f"UPDATE inbound_events SET status = 'pending', next_attempt_at = NULL WHERE workspace_id = '{WS}' AND status <> 'rejected'")
        before = sql("SELECT (SELECT count(*) FROM messages), (SELECT count(*) FROM interaction_events), (SELECT count(*) FROM interactions)")
        claimed, res = self.normalize()
        self.assertEqual(claimed, 9)
        self.assertEqual(res[3:], ["7", "1", "1"])
        after = sql("SELECT (SELECT count(*) FROM messages), (SELECT count(*) FROM interaction_events), (SELECT count(*) FROM interactions)")
        self.assertEqual(before, after)
        self.assertEqual(sql("SELECT status FROM interactions WHERE interaction_id = 'INT-FX-001'"), "RESOLVED")

        # O chat aparece (sincronização) e a mensagem que esperava entra na próxima tentativa.
        sql(f"INSERT INTO chats (workspace_id, chat_id, context_id, agent_id) VALUES ('{WS}', 'CTX-FX-404', NULL, '{AG}');"
            "UPDATE inbound_events SET next_attempt_at = now() - interval '1 second' WHERE payload->>'messageId' = 'MSG-FX-404'")
        claimed, res = self.normalize()
        self.assertEqual((claimed, res[0], res[3]), (1, "1", "1"))
        self.assertEqual(sql("SELECT chat_id FROM messages WHERE message_id = 'MSG-FX-404'"), "CTX-FX-404")

    def test_04_api_values_win_and_waiting_gives_up(self):
        sql(f"""INSERT INTO messages (workspace_id, message_id, chat_id, role, text, sent_at, source)
                VALUES ('{WS}', 'MSG-API-1', 'public-api-{AG}-CTX-FX-001', 'user', 'texto da API', now(), 'api')""")
        self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), messageId="MSG-API-1", message="texto do webhook"))
        self.normalize()
        self.assertEqual(sql("SELECT text, source, from_ad FROM messages WHERE message_id = 'MSG-API-1'"), "texto da API|api|t")
        # Espera crescente e desistência após 10 tentativas.
        row = self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), messageId="MSG-NUNCA", contextId="CTX-NUNCA"))
        sql(f"UPDATE inbound_events SET attempts = 9 WHERE id = {row[0]}")
        self.normalize()
        self.assertEqual(sql(f"SELECT status, error, attempts FROM inbound_events WHERE id = {row[0]}"), "failed|chat_unresolved|10")

    def test_05_stuck_and_failed_batches(self):
        row = self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), messageId="MSG-PRESO"))
        sql(f"UPDATE inbound_events SET status = 'processing', locked_until = now() - interval '1 minute', attempts = 3 WHERE id = {row[0]}")
        claimed = call("normalize-claim.sql", "100")
        self.assertEqual([r[0] for r in claimed], [row[0]], "evento preso volta à fila")
        call("normalize-retry.sql", [{"id": int(row[0])}], "lote falhou: erro simulado")
        self.assertEqual(sql(f"SELECT status, attempts, next_attempt_at > now() + interval '19 minutes' FROM inbound_events WHERE id = {row[0]}"),
                         "retry|4|t")
        sql(f"UPDATE inbound_events SET status = 'processing', locked_until = now() - interval '1 minute', attempts = 10 WHERE id = {row[0]}")
        self.assertEqual(call("normalize-claim.sql", "100"), [])
        self.assertEqual(call("normalize-expire.sql"), [[row[0]]])
        self.assertEqual(sql(f"SELECT status, error FROM inbound_events WHERE id = {row[0]}"), "failed|lote falhou: erro simulado")


    def test_06_status_only_moves_forward(self):
        for event, iid in (("onStartInteraction", "INT-ST"), ("onFinishInteraction", "INT-ST")):
            self.ingest(event, dict(fx(f"{event}/001.json"), interactionId=iid))
        self.normalize()
        self.assertEqual(sql("SELECT status FROM interactions WHERE interaction_id = 'INT-ST'"), "RESOLVED")
        sql(f"INSERT INTO interactions (workspace_id, interaction_id, status) VALUES ('{WS}', 'INT-WAIT', 'RUNNING')")
        call("normalize-apply.sql", [], [], [{"event_id": 0, "workspace_id": WS, "interaction_id": "INT-WAIT", "status": "WAITING"}], [], [], "0")
        self.assertEqual(sql("SELECT status FROM interactions WHERE interaction_id = 'INT-WAIT'"), "WAITING")
        call("normalize-apply.sql", [], [], [{"event_id": 0, "workspace_id": WS, "interaction_id": "INT-WAIT", "status": "RUNNING"}], [], [], "0")
        self.assertEqual(sql("SELECT status FROM interactions WHERE interaction_id = 'INT-WAIT'"), "WAITING")

    def test_07_poison_event_does_not_block_others(self):
        sql("ALTER TABLE messages ADD CONSTRAINT teste_veneno CHECK (message_id <> 'MSG-VENENO') NOT VALID")
        try:
            bad = self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), messageId="MSG-VENENO"))
            good = self.ingest("onNewMessage", dict(fx("onNewMessage/001.json"), messageId="MSG-BOM"))
            claimed = call("normalize-claim.sql", "100")
            events = [{"id": int(r[0]), "workspace_id": r[1], "event_type": r[2], "payload": json.loads(r[3]), "received_at": r[4]}
                      for r in claimed]
            ok_ids, failed_ids = [], []
            for item in node_json(NORMALIZE_JS, json.dumps(events)):
                try:
                    call("normalize-apply.sql", item["messages"], item["interaction_events"], item["interactions"],
                         item["processed"], item["failed"], str(item["event_id"]))
                    ok_ids.append(item["event_id"])
                except Exception:
                    failed_ids.append({"id": item["event_id"]})
            self.assertEqual(failed_ids, [{"id": int(bad[0])}])
            self.assertIn(int(good[0]), ok_ids)
            call("normalize-retry.sql", failed_ids, "apply_failed: teste")
            self.assertEqual(sql(f"SELECT status FROM inbound_events WHERE id IN ({bad[0]}, {good[0]}) ORDER BY id"), "retry\nprocessed")
        finally:
            sql("ALTER TABLE messages DROP CONSTRAINT IF EXISTS teste_veneno")

    def test_09_events_without_id_are_deduplicated_only_within_the_window(self):
        body = {k: v for k, v in fx("real/onTransfer/001.json")["payload"].items()}
        body["agentId"] = AG
        prep = node_json(PREPARE_JS, SECRET, "onTransfer", json.dumps(body))
        self.assertIsNone(prep["native_key"], "onTransfer real não traz ID")

        def send():
            return call("ingest-register.sql", SECRET, "onTransfer", prep["payload"], prep["headers"], AG, "", "", "")[0]

        first, again = send(), send()
        self.assertEqual((again[0], again[4]), (first[0], "t"), "repetição imediata")
        prev = "regexp_replace(dedupe_key, '[0-9]+$', '') || (floor(extract(epoch FROM now()) / 600)::bigint - 1)"
        sql(f"UPDATE inbound_events SET dedupe_key = {prev}, received_at = now() - interval '4 minutes' WHERE id = {first[0]}")
        self.assertEqual(send()[0], first[0], "repetição que cruza a janela ainda é a mesma")
        sql(f"UPDATE inbound_events SET received_at = now() - interval '11 minutes' WHERE id = {first[0]}")
        second = send()
        self.assertNotEqual(second[0], first[0], "transferência posterior do mesmo cliente é outro evento")
        self.assertEqual((second[2], second[4]), ("pending", "f"))

    def test_08_refusals_limited_per_hour(self):
        for _ in range(3):
            call("ingest-refusal.sql", "invalid_secret", "onNewMessage")
        call("ingest-refusal.sql", "unknown_event", "desconhecido")
        self.assertEqual(sql("SELECT count(*) FROM processing_failures WHERE input_ref LIKE 'webhook:%'"), "2")
        self.assertEqual(sql("SELECT count(*) FROM processing_failures WHERE error_message LIKE '%segredo-%'"), "0")


if __name__ == "__main__":
    unittest.main(verbosity=2)
