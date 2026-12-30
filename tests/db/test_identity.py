"""Testes da identidade única (migração 0010, identity-state/apply/queue.sql) com a lógica real de src/identity.js (D-072).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_identity. Dados fictícios.
As consultas e o código são os mesmos embutidos em GPTM | VENDEDOR | IDENTIDADE | VINCULO.
Uso: python -I tests/db/test_identity.py
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import PgError, psql  # noqa: E402

TEST_DB = "gptm_intel_test_identity"
WS, OTHER = "WSIDE1", "WSIDE2"
SQL_DIR = REPO / "workflows" / "vendedor" / "sql"
PLAN = ("const I=require('./workflows/vendedor/src/identity.js');let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{"
        "const x=JSON.parse(t);console.log(JSON.stringify(I.identityPlan(x.state,x.decisions)))})")


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(value) -> str:
    if value is None:
        return "NULL"
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    assert "$q$" not in text
    return f"$q${text}$q$"


def call(name: str, *params) -> list[dict]:
    query = (SQL_DIR / name).read_text(encoding="utf-8").strip().rstrip(";")
    out = sql(f"PREPARE s AS SELECT to_jsonb(z) FROM (\n{query}\n) z;\nEXECUTE s({', '.join(lit(p) for p in params)});\nDEALLOCATE s;") if not name.endswith("apply.sql") else \
        sql(f"PREPARE s AS {query};\nEXECUTE s({', '.join(lit(p) for p in params)});\nDEALLOCATE s;")
    if name.endswith("apply.sql"):
        return [dict(zip(("links_changed", "reviews_changed", "links_written"), map(int, line.split("|")))) for line in out.splitlines() if line]
    return [json.loads(line) for line in out.splitlines() if line.startswith("{")]


def state(decided=(), ws=WS, limit="1000") -> dict:
    return call("identity-state.sql", ws, [str(d["review_id"]) for d in decided], limit)[0]


def run(decisions=(), ws=WS, limit="1000") -> dict:
    """Uma execução do workflow, sem a planilha."""
    payload = json.dumps({"state": state(decisions, ws, limit), "decisions": list(decisions)}, ensure_ascii=False)
    r = subprocess.run(["node", "-e", PLAN], input=payload, capture_output=True, text=True, encoding="utf-8", cwd=REPO, check=True)
    result = json.loads(r.stdout)
    result["applied"] = call("identity-apply.sql", ws, result["plan"])[0]
    return result


def contact(cid, name=None, phone=None, email=None, ws=WS, synthetic=False, seen="2026-12-01", chat="Z_API"):
    sql(f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164, email, first_seen_at) VALUES ('{ws}', '{cid}', {lit(name)}, {lit(phone)}, {lit(email)}, '{seen}');"
        f"INSERT INTO chats (workspace_id, chat_id, contact_id, chat_type, is_synthetic) VALUES ('{ws}', 'CH-{cid}', '{cid}', '{chat}', {str(synthetic).lower()});")


def person(cid, ws=WS):
    return sql(f"SELECT person_id FROM identity_links WHERE workspace_id = '{ws}' AND contact_id = '{cid}'")


def review(a, b, ws=WS):
    out = sql(f"SELECT jsonb_build_object('review_id', id, 'status', status, 'reason', reason, 'by', decided_by) FROM identity_reviews "
              f"WHERE workspace_id = '{ws}' AND (contact_id, candidate_contact_id) IN (('{a}', '{b}'), ('{b}', '{a}'))")
    return json.loads(out) if out else None


def queue(ws=WS):
    return {str(r["review_id"]): r for t in call("identity-queue.sql", ws) for r in t["reviews"]}


class IdentityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def setUp(self):
        sql("TRUNCATE identity_link_changes, identity_reviews, identity_links, messages, chats, contacts, tenant_configs, tenants CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Ficticio {w}'); INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES "
                      f"('{w}', 1, true, '{{\"shadow_mode\": true, \"analysis\": {{}}, \"alerts\": {{}}, \"sheets\": {{}}, \"crm\": {{}}, \"rules\": {{}}}}', 'teste');" for w in (WS, OTHER)))

    def test_keys(self):
        row = sql("SELECT identity_phone_key('+5511987654321'), identity_phone_key('+551187654321'), identity_phone_key('+11987654321'), identity_phone_key('+4915112345678'), identity_phone_key(NULL)")
        self.assertEqual(row, "1187654321|1187654321|1187654321||")
        names = {"José  da Silva": "jose silva", "JOSÉ SILVA 🚀": "jose silva", "Ana": "", "Ana B": "", "João d'Ávila": "joao avila", "Conceição Araújo": "conceicao araujo", "": "", "😀": "", "李 小龙": ""}
        for name, key in names.items():
            self.assertEqual(sql(f"SELECT identity_name_key({lit(name)})"), key, name)
        self.assertEqual(sql("SELECT identity_email_key(' Ana@Exemplo.COM '), identity_email_key('sem-arroba'), identity_email_key('')"), "ana@exemplo.com||")

    def test_link_doubt_and_repeat(self):
        contact("A", "Maria da Silva", "+5511987654321", seen="2026-12-01")
        contact("B", "Mari", "+5511987654321", seen="2026-12-02", chat="WIDGET")
        contact("C", "Maria Silva", None, seen="2026-12-03", chat="WIDGET")
        contact("D", "Outra", "+551187654321", "d@exemplo.com", seen="2026-12-04")
        contact("E", None, None, "D@Exemplo.com", seen="2026-12-05", chat="WIDGET")
        r = run()
        self.assertEqual(r["count"], {"evaluated": 5, "decisions_applied": 0, "auto_linked": 2, "doubts": 2})
        self.assertEqual(person("A"), person("B"))
        self.assertEqual(person("D"), person("E"))
        self.assertEqual(len({person(x) for x in "ACD"}), 3)
        self.assertEqual((review("A", "C")["reason"], review("A", "C")["status"], review("A", "D")["reason"]), ("similar_name", "pending", "similar_phone"))
        self.assertEqual(sql("SELECT count(*), count(person_before) FROM identity_link_changes"), "5|0")
        before = sql("SELECT string_agg(contact_id || person_id, ',' ORDER BY contact_id) FROM identity_links")
        again = run()
        self.assertEqual((again["count"]["evaluated"], again["applied"]), (0, {"links_changed": 0, "reviews_changed": 0, "links_written": 0}))
        self.assertEqual(before, sql("SELECT string_agg(contact_id || person_id, ',' ORDER BY contact_id) FROM identity_links"))
        self.assertEqual({(x["reason"], x["linked"]) for x in queue().values()}, {("exact_phone", True), ("exact_email", True), ("similar_name", False), ("similar_phone", False)})
        self.assertNotIn("987654321", json.dumps(queue()))

    def test_same_plan_twice(self):
        contact("A", None, "+5511987654321")
        contact("B", None, "+5511987654321", seen="2026-12-02")
        r = run()
        self.assertEqual(r["applied"]["links_changed"], 2)
        ids = {**{link["contact_id"]: person(link["contact_id"]) for link in r["plan"]["links"]}}
        plan = {**r["plan"], "links": [{**link, "person": ids[link["contact_id"]]} for link in r["plan"]["links"]]}
        self.assertEqual(call("identity-apply.sql", WS, plan)[0]["links_changed"], 0)
        self.assertEqual(sql("SELECT (SELECT count(*) FROM identity_reviews), (SELECT count(*) FROM identity_link_changes)"), "1|2")

    def test_decisions_and_reversal(self):
        contact("A", "Maria Silva", "+5511987654321")
        contact("B", "Maria Silva", None, seen="2026-12-02", chat="WIDGET")
        run()
        rid = str(review("A", "B")["review_id"])
        first = person("B")
        run([{"review_id": rid, "decision": "same", "by": "Ana", "note": "confirmado"}])
        self.assertEqual(person("A"), person("B"))
        self.assertEqual((review("A", "B")["status"], review("A", "B")["by"]), ("same", "Ana"))
        self.assertEqual(sql(f"SELECT person_before = '{first}', method, changed_by, review_id FROM identity_link_changes WHERE person_before IS NOT NULL"), f"t|manual|Ana|{rid}")
        run([{"review_id": rid, "decision": "different", "by": "Bia", "note": ""}])
        self.assertNotEqual(person("A"), person("B"))
        # Separados: um dado igual que apareça depois não junta de novo.
        sql(f"UPDATE contacts SET phone_e164 = '+5511987654321' WHERE workspace_id = '{WS}' AND contact_id = 'B'")
        self.assertEqual(run()["count"], {"evaluated": 1, "decisions_applied": 0, "auto_linked": 0, "doubts": 0})
        self.assertNotEqual(person("A"), person("B"))

    def test_changed_contact_is_evaluated_again(self):
        contact("A", None, None, "x@exemplo.com")
        contact("B", None, "+5511900000009", seen="2026-12-02")
        run()
        self.assertNotEqual(person("A"), person("B"))
        sql("UPDATE contacts SET email = 'X@exemplo.com' WHERE contact_id = 'B'")
        self.assertEqual(run()["count"]["auto_linked"], 1)
        self.assertEqual(person("A"), person("B"))
        # Anonimização (retenção): o vínculo fica e o resumo dos dados antigos some.
        key = sql("SELECT evaluated_key FROM identity_links WHERE contact_id = 'B'")
        sql("UPDATE contacts SET name = NULL, phone_e164 = NULL, email = NULL")
        run()
        self.assertEqual(person("A"), person("B"))
        self.assertNotEqual(key, sql("SELECT evaluated_key FROM identity_links WHERE contact_id = 'B'"))
        self.assertEqual(sql("SELECT count(DISTINCT evaluated_key) FROM identity_links"), "1")

    def test_isolation_synthetic_and_limit(self):
        phone = "+5511987654321"
        contact("A", "Maria Silva", phone)
        contact("A", "Maria Silva", phone, ws=OTHER)
        contact("LAB", "Maria Silva", phone, synthetic=True)
        run()
        run(ws=OTHER)
        self.assertNotEqual(person("A"), person("A", OTHER))
        self.assertEqual((person("LAB"), sql("SELECT count(*) FROM identity_reviews")), ("", "0"))
        for i in range(5):
            contact(f"N{i}", None, "+5511900000001", seen=f"2026-12-1{i}")
        self.assertEqual([run(limit="2")["count"]["evaluated"] for _ in range(4)], [2, 2, 1, 0])
        self.assertEqual(len({person(f"N{i}") for i in range(5)}), 1)

    def test_common_name_is_not_a_doubt(self):
        for i in range(7):
            contact(f"M{i}", "Maria Silva", f"+55119{i}0000001", seen=f"2026-12-1{i}")
        self.assertEqual(state()["common_names"], 1)
        self.assertEqual(run()["count"]["doubts"], 0)

    def test_queue_hides_answered_doubts_and_old_rows(self):
        contact("A", "Maria Silva", None, "a@exemplo.com")
        contact("B", "Maria Silva", None, "b@exemplo.com", seen="2026-12-02")
        contact("B2", "Bia", None, "b@exemplo.com", seen="2026-12-03")
        contact("A2", "Bia", None, "a@exemplo.com", seen="2026-12-04")
        run()
        sql(f"INSERT INTO identity_reviews (workspace_id, contact_id, candidate_contact_id, reason, status) VALUES ('{WS}', 'A2', 'B2', 'similar_name', 'pending') ON CONFLICT DO NOTHING")
        doubts = [k for k, v in queue().items() if v["status"] == "pending"]
        self.assertEqual(len(doubts), 2)
        rid = str(review("A", "B")["review_id"])
        run([{"review_id": rid, "decision": "different", "by": "Ana", "note": ""}])
        self.assertEqual([k for k, v in queue().items() if v["status"] == "pending"], [])
        self.assertIn(rid, queue())
        sql("UPDATE identity_reviews SET updated_at = now() - interval '31 days'")
        self.assertEqual(queue(), {})

    def test_constraints(self):
        contact("A")
        contact("B", seen="2026-12-02")
        run()
        with self.assertRaises(PgError):
            sql(f"INSERT INTO identity_reviews (workspace_id, contact_id, candidate_contact_id, reason, status) VALUES ('{WS}', 'A', 'B', 'similar_name', 'same')")
        sql(f"INSERT INTO identity_reviews (workspace_id, contact_id, candidate_contact_id, reason, status) VALUES ('{WS}', 'A', 'B', 'similar_name', 'pending')")
        with self.assertRaises(PgError):
            sql(f"INSERT INTO identity_reviews (workspace_id, contact_id, candidate_contact_id, reason, status) VALUES ('{WS}', 'B', 'A', 'similar_name', 'pending')")

    def test_deleting_contact_removes_its_identity(self):
        contact("A", None, "+5511987654321")
        contact("B", None, "+5511987654321", seen="2026-12-02")
        run()
        sql("DELETE FROM chats WHERE contact_id = 'B'; DELETE FROM contacts WHERE contact_id = 'B';")
        self.assertEqual(sql("SELECT (SELECT count(*) FROM identity_links), (SELECT count(*) FROM identity_reviews), (SELECT count(*) FROM identity_link_changes)"), "1|0|1")

    def test_volume(self):
        sql(f"INSERT INTO contacts (workspace_id, contact_id, name, phone_e164, first_seen_at) SELECT '{WS}', 'V' || i, 'Pessoa ' || chr(97 + i % 26) || chr(97 + i / 26 % 26) || chr(97 + i / 676), "
            f"'+55119' || lpad((i / 2)::text, 8, '0'), now() - i * interval '1 minute' FROM generate_series(0, 2999) i; ANALYZE contacts;")
        self.assertEqual([run()["count"]["evaluated"] for _ in range(4)], [1000, 1000, 1000, 0])
        self.assertEqual(sql("SELECT count(DISTINCT person_id) FROM identity_links"), "1500")


if __name__ == "__main__":
    unittest.main()
