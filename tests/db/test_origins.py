"""Testes da origem e conversão dos contatos (origin-months.sql) da automação 8 (D-081).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_origins_<pid>. Dados fictícios.
A consulta é a mesma embutida em GPTM | ESTRATEGICO | ORIGEM | RELATORIO; as contagens são conferidas por um cálculo à parte.
Uso: python -I tests/db/test_origins.py
"""
from __future__ import annotations

import collections
import datetime as dt
import json
import os
import pathlib
import random
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import psql  # noqa: E402

TEST_DB = f"gptm_intel_test_origins_{os.getpid()}"
WS, OTHER = "WSORI1", "WSORI2"
QUERY = REPO / "workflows" / "estrategico" / "sql" / "origin-months.sql"
CONFIG = {"shadow_mode": True, "analysis": {}, "alerts": {}, "sheets": {"spreadsheet_id": "ficticia"}, "crm": {}, "rules": {}}
TZ = dt.timezone(dt.timedelta(hours=-3))  # Brasília, sem horário de verão desde 2019
TABLES = "opportunities, identity_links, messages, interactions, chats, contacts, agents, tenant_configs, tenants"
COUNTS = ["people", "returned", "human", "interested", "likely", "won", "lost", "open"]


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def lit(v) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, (bool, int)):
        return str(v).lower()
    return "$q$" + (json.dumps(v, ensure_ascii=False) if isinstance(v, dict) else v.isoformat() if isinstance(v, dt.datetime) else str(v)) + "$q$"


NOW = dt.datetime.now(TZ)


def month(back: int, day: int = 1, hour: float = 12) -> dt.datetime:
    m = NOW.year * 12 + NOW.month - 1 - back
    return dt.datetime(m // 12, m % 12 + 1, 1, tzinfo=TZ) + dt.timedelta(days=day - 1, hours=hour)


class Scene:
    """Monta conversas: cada mensagem é (quem, quando, campos extras)."""

    def __init__(self):
        self.out, self.n = [], 0

    def chat(self, key, messages, ws=WS, agent="AG1", kind="Z_API", contact=True, created=None, synthetic=False, context=None):
        cid = f"CT-{key}" if contact is True else contact
        if cid:
            self.out.append(f"INSERT INTO contacts (workspace_id, contact_id, name) VALUES ('{ws}', '{cid}', 'Pessoa Teste') ON CONFLICT DO NOTHING;")
        self.out.append(f"INSERT INTO chats (workspace_id, chat_id, contact_id, agent_id, chat_type, created_at, is_synthetic, context_id) VALUES ('{ws}', '{key}', {lit(cid or None)}, {lit(agent)}, {lit(kind)}, {lit(created)}, {lit(synthetic)}, {lit(context)});")
        for who, at, *extra in messages:
            x = extra[0] if extra else {}
            self.n += 1
            self.out.append(f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, sent_at, from_ad, referral, human_user_id, source) VALUES ('{ws}', 'M{self.n}', '{key}', "
                            f"'{'user' if who == 'c' else 'assistant'}', 'TEXT', {lit(at)}, {lit(x.get('ad'))}, {lit(x.get('ref'))}, {lit('U1' if who == 'p' else None)}, '{'webhook' if 'ad' in x or 'ref' in x else 'api'}');")
        return self

    def deal(self, chat, status="open", stage="negociando", hot=True, ws=WS):
        closed = "'Ana Teste', now()" if status != "open" else "NULL, NULL"
        self.out.append(f"INSERT INTO opportunities (workspace_id, chat_id, status, score, stage, analyst_run_id, last_customer_message_at, hot_at, closed_by, closed_at) "
                        f"VALUES ('{ws}', '{chat}', '{status}', 80, {lit(stage)}, 1, now(), {'now()' if hot else 'NULL'}, {closed});")
        return self

    def save(self):
        sql("\n".join(self.out))
        return self


def report(ws=WS) -> dict | None:
    q = QUERY.read_text(encoding="utf-8").strip().rstrip(";")
    got = sql(f"PREPARE s AS {q};\nSELECT 1 WHERE false;\nEXECUTE s($q${ws}$q$);\nDEALLOCATE s;")
    rows = [line.split("|", 2) for line in got.splitlines() if line]
    out = {}
    for w, has, rest in rows:
        dec, at, parts = json.JSONDecoder(), 0, []
        while at < len(rest):  # três JSON separados por "|"
            v, end = dec.raw_decode(rest, at)
            parts.append(v)
            at = end + 1
        out[w] = {"has_results": has == "t", "months": parts[0], "groups": parts[1], "agents": parts[2]}
    return out if ws == "" else out.get(ws)


def kinds(r, n=0) -> dict:
    c = collections.Counter()
    for g in r["groups"]:
        if g["n"] == n:
            c[g["kind"]] += g["people"]
    return dict(c)


def total(r, n=None) -> list[int]:
    return [sum(g[k] for g in r["groups"] if n is None or g["n"] == n) for k in COUNTS]


AD, NO = {"ad": True}, {"ad": False}


class Origins(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        psql(f"CREATE DATABASE {TEST_DB}", db="postgres", superuser=True)
        psql(f"ALTER DATABASE {TEST_DB} OWNER TO gptm_intel", db="postgres", superuser=True)
        r = subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), "up", "--db", TEST_DB], capture_output=True, text=True, encoding="utf-8")
        assert r.returncode == 0, r.stdout + r.stderr

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)", db="postgres", superuser=True)

    def setUp(self):
        self.s = Scene()  # a limpeza vai junto com o primeiro save(): menos idas ao banco
        self.s.out.append(f"TRUNCATE {TABLES} CASCADE;" + "".join(
            f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Teste'); INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, $c${json.dumps(CONFIG)}$c$, 'teste');"
            f"INSERT INTO agents (workspace_id, agent_id, name, role) VALUES ('{w}', 'AG1', 'Vendas', 'analyzed'), ('{w}', 'AG2', 'Suporte', 'analyzed'), ('{w}', 'AN', 'Analista', 'analyst');" for w in (WS, OTHER)))

    def config(self, **k):
        sql(f"UPDATE tenant_configs SET config = {lit({**CONFIG, **k})}::jsonb WHERE workspace_id = '{WS}'")

    def test_origin_only_from_what_was_informed(self):
        t = month(0)
        ref = {"headline": "Oferta", "source_id": "1", "source_url": "https://x.test/a?gclid=1#b"}
        (self.s.chat("A", [("c", t, {"ad": True, "ref": ref})]).chat("B", [("c", t, {"ad": False, "ref": {"sourceId": "2", "sourceUrl": "https://x.test/c#x", "title": "Indicação"}})])
         .chat("C", [("c", t, NO)]).chat("D", [("c", t)]).chat("E", [("c", t, {"ref": {}})]).chat("F", [("c", t), ("c", t + dt.timedelta(hours=1), NO)]).save())
        r = report()
        self.assertEqual(kinds(r), {"ad": 1, "referral": 1, "none": 1, "unknown": 3}, "sem dado na primeira mensagem não se supõe nada")
        by = {g["kind"]: g for g in r["groups"]}
        self.assertEqual([by["ad"][k] for k in ("title", "ref_id", "url")], ["Oferta", "1", "https://x.test/a"], "endereço sem parâmetros")
        self.assertEqual([by["referral"][k] for k in ("title", "ref_id", "url")], ["Indicação", "2", "https://x.test/c"])
        self.assertEqual([by["none"][k] for k in ("title", "ref_id", "url")], [None] * 3)
        self.assertEqual(r["months"][0], NOW.strftime("%Y-%m"))
        self.assertEqual(len(r["months"]), 4)

    def test_origin_window_is_the_first_24_hours(self):
        t, h = month(0), lambda x: month(0) + dt.timedelta(hours=x)
        (self.s.chat("A", [("c", t, NO), ("c", h(24), AD)]).chat("B", [("c", t, NO), ("c", h(24.01), AD)])
         .chat("C", [("a", t, AD), ("c", h(1), NO), ("a", h(2), AD)]).chat("D", [("a", h(-1)), ("c", t, AD)])
         .chat("E", [("c", t, {"ref": {"title": "Outra"}}), ("c", h(2), {"ad": True, "ref": {"title": "Do anúncio"}})]).save())
        r = report()
        self.assertEqual(kinds(r), {"ad": 3, "none": 2}, "clique dias depois não muda de onde o contato veio, e mensagem da empresa não conta")
        self.assertIn("Do anúncio", [g["title"] for g in r["groups"]], "o detalhe é o da mensagem do anúncio")

    def test_month_of_arrival_in_brasilia(self):
        first = month(0, 1, 0)
        (self.s.chat("A", [("c", first)]).chat("B", [("c", first - dt.timedelta(seconds=1))])
         .chat("C", [("c", first + dt.timedelta(hours=2))], created=first - dt.timedelta(hours=1))   # a conversa começou no mês anterior
         .chat("D", [("c", month(3, 1, 0))]).chat("E", [("c", month(3, 1, 0) - dt.timedelta(seconds=1)), ("c", first)])  # contato antigo que voltou
         .chat("F", [("a", first)]).save())  # nunca escreveu
        self.assertEqual([total(report(), n)[0] for n in range(4)], [1, 2, 0, 1])

    def test_person_counts_once_with_the_first_conversation(self):
        (self.s.chat("A", [("c", month(1), AD)], kind="Z_API").chat("B", [("c", month(0), NO), ("p", month(0))], kind="WIDGET", agent="AG2").chat("C", [("c", month(0), NO)], contact="CT-A", kind="INSTAGRAM")
         .deal("B", "won").save())
        self.assertEqual([total(report(), n)[0] for n in (0, 1)], [1, 1], "o mesmo contato em duas conversas é um só")
        sql(f"INSERT INTO identity_links (workspace_id, contact_id, person_id, method, linked_by) SELECT '{WS}', c, '00000000-0000-4000-8000-000000000001', 'exact_phone', 'auto' FROM unnest(ARRAY['CT-A', 'CT-B']) c")
        r = report()
        self.assertEqual([total(r, n)[0] for n in (0, 1)], [0, 1])
        g = r["groups"][0]
        self.assertEqual((g["kind"], g["chat_type"], g["agent_id"], g["won"], g["returned"], g["human"]), ("ad", "Z_API", "AG1", 1, 1, 1), "resultado e comportamento valem para a pessoa inteira")

    def test_result_only_from_a_person(self):
        t = month(0)
        for k in "ABCDEFG":
            self.s.chat(k, [("c", t)])
        (self.s.deal("A", "won").deal("A", "open", "pronto")   # comprou e voltou a se interessar
         .deal("B", "lost").deal("B", "open", "pronto")        # perdeu uma, a outra está aberta
         .deal("C", "lost", "pronto").deal("D", "open", "negociando").deal("E", "open", None).deal("F", "open", "pronto", hot=False).save())  # F não chegou à planilha
        r = report()
        self.assertTrue(r["has_results"])
        self.assertEqual(dict(zip(COUNTS, total(r))), {"people": 7, "returned": 0, "human": 0, "interested": 5, "likely": 1, "won": 1, "lost": 1, "open": 3})

    def test_no_results_without_the_radar(self):
        self.s.chat("A", [("c", month(0))]).chat("A", [("c", month(0))], ws=OTHER).deal("A", "won", ws=OTHER).save()
        self.assertFalse(report()["has_results"])
        self.assertTrue(report(OTHER)["has_results"])

    def test_behaviour(self):
        d = month(0, 1, 23)
        (self.s.chat("A", [("c", d), ("c", d + dt.timedelta(hours=2))]).chat("B", [("a", d - dt.timedelta(hours=30)), ("c", d), ("c", d + dt.timedelta(minutes=59)), ("a", d + dt.timedelta(hours=30))])
         .chat("C", [("c", d), ("p", d + dt.timedelta(hours=30))]).save())
        self.assertEqual(dict(zip(COUNTS, total(report()))), {"people": 3, "returned": 1, "human": 1, "interested": 0, "likely": 0, "won": 0, "lost": 0, "open": 0}, "voltar é o cliente escrever em outro dia de Brasília")

    def test_agent_of_the_first_service(self):
        t = month(0)
        self.s.chat("A", [("c", t)], agent="AG2").chat("B", [("c", t)], agent="AG2")
        self.s.out.append(f"INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at) VALUES ('{WS}', 'I2', 'A', 'AG2', 'RUNNING', {lit(t + dt.timedelta(days=1))}), ('{WS}', 'I1', 'A', 'AG1', 'RESOLVED', {lit(t)}), ('{WS}', 'I0', 'A', NULL, 'RESOLVED', {lit(t - dt.timedelta(days=1))});")
        self.s.save()
        self.assertEqual(sorted(g["agent_id"] for g in report()["groups"]), ["AG1", "AG2"], "quem atendeu primeiro; sem atendimento, o agente da conversa")

    def test_who_stays_out(self):
        t = month(0)
        (self.s.chat("A", [("c", t)]).chat("SYN", [("c", t)], synthetic=True).chat("LAB", [("c", t)], context="gptm-lab-1").chat("API", [("c", t)], kind="API").chat("AN", [("c", t)], agent="AN").chat("NA", [("c", t)], agent=None)
         .chat("A", [("c", t)], ws=OTHER).save())
        self.config(analysis={"excluded_chat_types": ["API"], "excluded_context_prefixes": ["gptm-lab-"]})
        self.assertEqual(total(report())[0], 1)
        self.config(analysis={})
        self.assertEqual(total(report())[0], 3, "as exclusões são as da configuração do cliente")
        sql(f"UPDATE chats SET chat_type = NULL, context_id = NULL WHERE chat_id = 'A'")
        self.config(analysis={"excluded_chat_types": ["API"], "excluded_context_prefixes": ["gptm-lab-"]})
        self.assertEqual(total(report())[0], 1, "canal desconhecido não exclui o contato")

    def test_which_clients_have_a_line(self):
        self.s.chat("A", [("c", month(0))]).save()
        both = report("")
        self.assertEqual([(w, total(both[w])[0]) for w in sorted(both)], [(WS, 1), (OTHER, 0)], "clientes não se misturam")
        self.config(sheets={})
        self.assertIsNone(report(), "sem planilha")
        self.config()
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{WS}'")
        self.assertIsNone(report(), "cliente inativo")

    def test_against_a_separate_calculation(self):
        rng = random.Random(8)
        chats, deals = {}, []
        for i in range(240):
            who = f"CT-{rng.randrange(150)}"
            start = month(rng.randrange(5), rng.randrange(1, 27), rng.uniform(0, 24))
            msgs = [("c", start, rng.choice([{}, NO, AD, {"ad": False, "ref": {"title": rng.choice("XY")}}]))]
            for _ in range(rng.randrange(5)):
                msgs.append((rng.choice("ccap"), start + dt.timedelta(hours=rng.choice([1, 10, 23, 25, 60])), rng.choice([{}, {}, NO, AD])))
            chats[f"H{i:03d}"] = dict(who=who, msgs=msgs, kind=rng.choice(["Z_API", "WIDGET", None]), agent=rng.choice(["AG1", "AG2"]), ws=rng.choice([WS, WS, OTHER]))
        for k, c in chats.items():
            self.s.chat(k, c["msgs"], ws=c["ws"], agent=c["agent"], kind=c["kind"], contact=c["who"])
            if rng.random() < 0.4:
                d = dict(chat=k, status=rng.choice(["open", "won", "lost"]), stage=rng.choice(["pronto", "avaliando", None]), hot=rng.random() < 0.8)
                deals.append(d)
                self.s.deal(k, d["status"], d["stage"], d["hot"], ws=c["ws"])
        self.s.save()
        both = report("")
        for ws in (WS, OTHER):
            want = collections.defaultdict(lambda: [0] * len(COUNTS))
            people = collections.defaultdict(list)
            for k, c in chats.items():
                if c["ws"] == ws:
                    people[c["who"]].append(k)
            for keys in people.values():
                first = min(keys, key=lambda k: (chats[k]["msgs"][0][1], k))
                c, start = chats[first], chats[first]["msgs"][0][1]
                n = (NOW.year * 12 + NOW.month) - (start.year * 12 + start.month)
                if n > 3:
                    continue
                near = [x[2] for x in c["msgs"] if x[0] == "c" and x[1] <= start + dt.timedelta(hours=24)]
                ref = next((x["ref"]["title"] for x in near if "ref" in x), None)
                kind = "ad" if any(x.get("ad") for x in near) else "referral" if ref else "none" if near[0].get("ad") is False else "unknown"
                mine = [m for k in keys for m in chats[k]["msgs"]]
                st = [d for d in deals if d["chat"] in keys and d["hot"]]
                won, opened = any(d["status"] == "won" for d in st), any(d["status"] == "open" for d in st)
                row = [1, len({m[1].date() for m in mine if m[0] == "c"}) > 1, any(m[0] == "p" for m in mine), bool(st),
                       not won and any(d["status"] == "open" and d["stage"] == "pronto" for d in st), won, bool(st) and not won and not opened, opened and not won]
                key = (n, kind, ref, c["kind"], c["agent"])
                want[key] = [a + int(b) for a, b in zip(want[key], row)]
            got = {(g["n"], g["kind"], g["title"], g["chat_type"], g["agent_id"]): [g[k] for k in COUNTS] for g in both[ws]["groups"]}
            self.assertEqual(got, dict(want))
            self.assertGreater(len(got), 20)


if __name__ == "__main__":
    unittest.main(verbosity=2)
