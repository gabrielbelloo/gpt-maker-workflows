"""Testes dos indicadores de gargalo (migração 0015, bottleneck-stats.sql, sync-messages-upsert.sql) da automação 18 (D-078).

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test_bottlenecks_<pid>. Dados fictícios.
A consulta é a mesma embutida em GPTM | ESTRATEGICO | GARGALOS | INDICADORES; o percentil é conferido por um cálculo à parte.
Uso: python -I tests/db/test_bottlenecks.py
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import pathlib
import random
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import PgError, psql  # noqa: E402

TEST_DB = f"gptm_intel_test_bottlenecks_{os.getpid()}"
WS, OTHER = "WSGAR1", "WSGAR2"
STATS = REPO / "workflows" / "estrategico" / "sql" / "bottleneck-stats.sql"
UPSERT = REPO / "workflows" / "core" / "sql" / "sync-messages-upsert.sql"
CONFIG = json.dumps({"shadow_mode": True, "analysis": {}, "alerts": {}, "sheets": {"spreadsheet_id": "ficticia"}, "crm": {}, "rules": {"bottlenecks": {"min_minutes": {"human_wait": 7}}}})
TZ = dt.timezone(dt.timedelta(hours=-3))  # Brasília, sem horário de verão desde 2019
TABLES = "attendants, messages, interactions, interaction_events, chats, contacts, agents, tenant_configs, tenants"


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


def run(path: pathlib.Path, *params) -> str:
    """Executa a consulta como o node Postgres faz (parâmetros à parte)."""
    q = path.read_text(encoding="utf-8").strip().rstrip(";")
    return sql(f"PREPARE s AS {q};\nEXECUTE s({', '.join('$q$' + p + '$q$' for p in params)});\nDEALLOCATE s;")


TODAY = dt.datetime.now(TZ).date()


def when(days: int, clock: str = "10:00:00") -> dt.datetime:
    return dt.datetime.combine(TODAY - dt.timedelta(days=days), dt.time.fromisoformat(clock), TZ)


EVENTS = {"c": ("user", None, None), "a": ("assistant", None, None), "p": ("assistant", "U1", None), "P": ("assistant", "U2", None), "x": ("assistant", None, None),
          "start": ("system", None, "START_INTERACTION_AGENT"), "queue": ("system", None, "TRANSFER_QUEUE"), "take": ("system", "U1", "START_INTERACTION_HUMAN"),
          "back": ("system", "U2", "TRANSFER_AGENT"), "end": ("system", None, "FINISH_INTERACTION_AGENT")}


class Scene:
    """Monta atendimentos: cada evento é 'tipo@segundos desde o início'."""

    def __init__(self):
        self.services, self.messages, self.count = [], [], 0

    def service(self, start: dt.datetime, events: str, end: float | None, chat="C1", ws=WS, agent="AG1"):
        self.count += 1
        iid = f"I{self.count}"
        stop = f"'{(start + dt.timedelta(seconds=end)).isoformat()}'" if end is not None else "NULL"
        self.services.append(f"('{ws}', '{iid}', '{chat}', '{agent}', '{'RESOLVED' if end is not None else 'RUNNING'}', '{start.isoformat()}', {stop})")
        for k, item in enumerate(events.split()):
            kind, at = item.split("@")
            role, user, note = EVENTS[kind]
            t = (start + dt.timedelta(seconds=float(at))).isoformat()
            self.messages.append(f"('{ws}', '{iid}-{k}', '{chat}', '{role}', '{'NOTIFICATION' if note else 'TEXT'}', '{t}', {k + 1}, {repr(user) if user else 'NULL'}, "
                                 f"{'true' if kind == 'x' else 'false'}, {repr(note) if note else 'NULL'}, 'api')")
        return iid

    def save(self):
        sql("INSERT INTO interactions (workspace_id, interaction_id, chat_id, agent_id, status, start_at, resolved_at) VALUES " + ",\n".join(self.services) + ";\n"
            "INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, sent_at, sequence, human_user_id, has_error, notification_type, source) VALUES " + ",\n".join(self.messages) + ";")


def stats(ws=WS) -> list[dict]:
    for line in run(STATS, ws).splitlines():
        if line.startswith(ws + "|"):
            return json.loads(line.split("|", 5)[5])
    raise AssertionError("cliente sem linha")


def pick(rows, metric, scope="total", id="", days=1):
    day = (TODAY - dt.timedelta(days=days)).isoformat()
    found = [r for r in rows if (r["metric"], r["scope"], r["id"], r["day"]) == (metric, scope, id, day)]
    return found[0] if found else None


def brief(r):
    return None if r is None else (r["n"], float(r["value"]), r["unanswered"])


INF = math.inf


class Bottlenecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"CREATE DATABASE {TEST_DB}", db="postgres", superuser=True)
        psql(f"ALTER DATABASE {TEST_DB} OWNER TO gptm_intel", db="postgres", superuser=True)
        cls.migrate("up")

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)", db="postgres", superuser=True)

    @staticmethod
    def migrate(*args):
        r = subprocess.run([sys.executable, "-I", str(REPO / "db" / "migrate.py"), *args, "--db", TEST_DB], capture_output=True, text=True, encoding="utf-8")
        assert r.returncode == 0, r.stdout + r.stderr

    def setUp(self):
        chats = [(WS, c, "false") for c in ("C1", "C2", "C3", "C4")] + [(WS, "SYN", "true"), (OTHER, "C1", "false")]
        sql(f"TRUNCATE {TABLES} CASCADE;"
            + "".join(f"INSERT INTO tenants (workspace_id, name) VALUES ('{w}', 'Teste'); INSERT INTO tenant_configs (workspace_id, version, active, config, created_by) VALUES ('{w}', 1, true, $c${CONFIG}$c$, 'teste');"
                      f"INSERT INTO agents (workspace_id, agent_id, name, role, synced_at) VALUES ('{w}', 'AG1', 'Suporte', 'analyzed', now()), ('{w}', 'AG2', 'Vendas', 'analyzed', now()), ('{w}', 'AN', 'Analista', 'analyst', now());" for w in (WS, OTHER))
            + "INSERT INTO chats (workspace_id, chat_id, is_synthetic) VALUES " + ", ".join(f"('{w}', '{c}', {s})" for w, c, s in chats) + ";"
            + f"INSERT INTO attendants (workspace_id, human_user_id, name, last_seen_at) VALUES ('{WS}', 'U1', 'Ana Teste', now());")
        self.s = Scene()

    def test_first_reply(self):
        s = self.s
        s.service(when(1), "start@-1 c@0 c@5 a@30 c@60 a@61", 61, "C1")                  # 30 s, da primeira mensagem
        s.service(when(1), "c@0 x@3 p@90", 90, "C2")                                      # envio com erro não é resposta
        s.service(when(1), "c@0", 0, "C3")                                                # ninguém respondeu
        s.service(when(1), "a@0 c@10 a@500", 500, "C4")                                   # a empresa escreveu primeiro
        s.save()
        r = stats()
        self.assertEqual(brief(pick(r, "first_reply")), (3, 90.0, 1))
        self.assertEqual(brief(pick(r, "first_reply", "hour", "10")), (3, 90.0, 1))
        self.assertEqual(pick(r, "first_reply", "agent", "AG1")["name"], "Suporte")
        self.assertIsNone(pick(r, "first_reply", "person", "U1"), "por atendente, só a espera")

    def test_human_wait(self):
        s = self.s
        s.service(when(1), "c@0 a@2 queue@10 c@20 take@130 p@400", 400, "C1")             # assumir encerra a espera: 120 s
        s.service(when(1), "c@0 queue@10 P@310", 310, "C2")                               # respondeu sem assumir: 300 s
        s.service(when(1), "c@0 queue@5 queue@20 back@65", 70, "C3")                      # pedido repetido é um só; voltou ao agente: 60 s
        s.service(when(1), "c@0 queue@10 take@20 back@30 queue@40 c@50", None, "C4")      # atendido em 10 s e, no segundo pedido, ninguém
        s.service(when(2), "c@0 take@50 p@60", 60, "C1")                                  # pessoa entrou sem pedido: não houve fila
        s.save()
        r = stats()
        self.assertEqual(brief(pick(r, "human_wait")), (5, 120.0, 1))
        self.assertEqual(brief(pick(r, "human_wait", "person", "U1")), (2, 10.0, 0))
        self.assertEqual(pick(r, "human_wait", "person", "U1")["name"], "Ana Teste")
        self.assertEqual(brief(pick(r, "human_wait", "person", "U2")), (1, 300.0, 0))
        self.assertIsNone(pick(r, "human_wait", "person", "U2")["name"], "atendente sem nome conhecido")
        self.assertIsNone(pick(r, "human_wait", days=2))
        self.assertEqual(brief(pick(r, "transfers")), (4, 1.25, 0), "5 pedidos em 4 atendimentos")
        self.assertEqual(brief(pick(r, "transfers", days=2)), (1, 0.0, 0))

    def test_duration_only_when_closed(self):
        self.s.service(when(1), "c@0 a@1", 600, "C1")
        self.s.service(when(1), "c@0 a@1", None, "C2")
        self.s.service(when(2, "23:50:00"), "c@0 a@1", 1200, "C3")  # termina depois da meia-noite: conta no dia do fim
        self.s.save()
        sql("UPDATE interactions SET resolved_at = start_at + interval '5 seconds' WHERE chat_id = 'C2'")  # reaberto: a data antiga de fim não vale
        r = stats()
        self.assertEqual(brief(pick(r, "duration")), (2, 600.0, 0))
        self.assertIsNone(pick(r, "duration", days=2))
        self.assertEqual(brief(pick(r, "first_reply", "hour", "23", 2)), (1, 1.0, 0), "hora de Brasília")

    def test_services_of_the_same_chat_do_not_mix(self):
        # Como no caso real: o segundo começou 5 s depois do primeiro, que terminou com uma pessoa.
        self.s.service(when(1), "start@-1 c@0 a@2 take@82 back@84", 84, "C1")
        self.s.service(when(1, "10:01:29"), "start@-1 c@0 queue@3", 3, "C1")
        self.s.save()
        r = stats()
        self.assertEqual(brief(pick(r, "human_wait")), (1, INF, 1))
        self.assertEqual(brief(pick(r, "first_reply")), (2, 2.0, 1))
        # A resposta que chega depois do encerramento, sem atendimento novo, ainda é a resposta.
        sql(f"INSERT INTO messages (workspace_id, message_id, chat_id, role, message_type, sent_at, human_user_id, source) VALUES ('{WS}', 'late', 'C1', 'assistant', 'TEXT', '{when(1, '11:01:32').isoformat()}', 'U1', 'api')")
        self.assertEqual(brief(pick(stats(), "human_wait")), (1, 3600.0, 0))

    def test_only_real_services_of_analyzed_agents_and_of_the_tenant(self):
        self.s.service(when(1), "c@0 a@1", 10, "C1")
        self.s.service(when(1), "c@0 a@1000", 1000, "SYN")
        self.s.service(when(1), "c@0 a@1000", 1000, "C2", agent="AN")
        self.s.service(when(1), "c@0 a@77", 77, "C1", ws=OTHER)
        self.s.save()
        self.assertEqual(brief(pick(stats(), "first_reply")), (1, 1.0, 0))
        self.assertEqual(brief(pick(stats(OTHER), "first_reply")), (1, 77.0, 0))
        self.assertEqual(len([x for x in run(STATS, "").splitlines() if x.startswith("WSGAR")]), 2, "vazio: todos os clientes")
        sql(f"UPDATE tenants SET status = 'paused' WHERE workspace_id = '{OTHER}'")
        self.assertEqual(len([x for x in run(STATS, "").splitlines() if x.startswith("WSGAR")]), 1, "cliente parado não entra")

    def test_only_closed_days_covered_by_the_sync(self):
        for days in (0, 1, 2, 7, 8):
            self.s.service(when(days, "00:00:01"), "c@0 a@1", 1, f"C{days % 4 + 1}")
        self.s.save()
        shown = lambda: sorted({(TODAY - dt.date.fromisoformat(r["day"])).days for r in stats()})
        self.assertEqual(shown(), [1, 2, 7], "hoje ainda não fechou; o oitavo dia já saiu")
        sql(f"UPDATE agents SET synced_at = '{when(1, '23:59:00').isoformat()}'")
        self.assertEqual(shown(), [2, 7], "ontem ainda pode ter mensagem por chegar")
        sql(f"UPDATE agents SET synced_at = '{when(0, '00:00:00').isoformat()}'")
        self.assertEqual(shown(), [1, 2, 7])
        sql("UPDATE agents SET synced_at = NULL")
        self.assertEqual(shown(), [], "cliente nunca sincronizado")

    def test_limit_is_the_p90_of_the_28_days_before(self):
        rnd = random.Random(18)
        waits, asked = {}, {}
        for days in range(1, 40):
            for k in range(rnd.randint(3, 8)):
                wait, silent = rnd.randint(10, 5000), rnd.random() < 0.04
                queue = rnd.random() < 0.5
                self.s.service(when(days, f"{8 + k:02d}:00:00"), "c@0" + ("" if silent else f" a@{wait}") + (" queue@6000 take@6100" if queue else ""), 7000, f"C{k % 4 + 1}")
                waits.setdefault(days, []).append(INF if silent and not queue else wait if not silent else INF)
                asked.setdefault(days, []).append(1 if queue else 0)
        self.s.save()
        r = stats()
        disc = lambda v, p: sorted(v)[max(math.ceil(p * len(v)) - 1, 0)]  # definição de percentile_disc
        for d in range(1, 8):
            base = [v for x in range(d + 1, d + 29) for v in waits[x]]
            got = pick(r, "first_reply", days=d)
            self.assertEqual((got["n"], float(got["value"]), got["base_n"], float(got["p90"]), got["covered"]), (len(waits[d]), disc(waits[d], 0.5), len(base), disc(base, 0.9), True), d)
            means = [sum(asked[x]) / len(asked[x]) for x in range(d + 1, d + 29) if len(asked[x]) >= 5]
            got = pick(r, "transfers", days=d)
            self.assertEqual((got["n"], got["base_n"]), (len(asked[d]), len(means)))
            self.assertAlmostEqual(float(got["value"]), sum(asked[d]) / len(asked[d]))
            self.assertAlmostEqual(float(got["p90"]), disc(means, 0.9))

    def test_covered_needs_data_28_days_before(self):
        for days in (1, 28):
            self.s.service(when(days), "c@0 a@1", 1, "C1")
        self.s.save()
        self.assertFalse(pick(stats(), "first_reply")["covered"], "27 dias antes ainda não são 4 semanas")
        self.assertFalse(pick(stats(), "transfers")["covered"])
        self.s = Scene(); self.s.count = 10
        self.s.service(when(29), "c@0 a@1", 1, "C2")
        self.s.save()
        self.assertTrue(pick(stats(), "first_reply")["covered"])
        self.assertTrue(pick(stats(), "transfers")["covered"])

    def test_sync_keeps_notification_type_and_attendant_name(self):
        msg = lambda **k: {"message_id": "M1", "chat_id": "C1", "role": "system", "message_type": "NOTIFICATION", "sent_at": when(1).isoformat(), "human_user_id": None, "human_user_name": None, "notification_type": None, **k}
        self.assertTrue(run(UPSERT, WS, json.dumps([msg(notification_type="TRANSFER_QUEUE"), msg(message_id="M2", human_user_id="U1", human_user_name="Ana Nova", sent_at="2126-01-01T00:00:00Z"),
                                                    msg(message_id="M3", human_user_id="U1", human_user_name="Ana Velha"), msg(message_id="M4", human_user_id="U9")]), "[]", "[]"))
        self.assertEqual(sql("SELECT notification_type FROM messages WHERE message_id = 'M1'"), "TRANSFER_QUEUE")
        self.assertEqual(sql(f"SELECT string_agg(human_user_id || ':' || name, ',') FROM attendants WHERE workspace_id = '{WS}'"), "U1:Ana Nova", "vale o nome da mensagem mais recente; sem nome não cria")
        run(UPSERT, WS, json.dumps([msg(), msg(message_id="M5", human_user_id="U1", human_user_name="Ana Velha")]), "[]", "[]")
        self.assertEqual(sql("SELECT notification_type FROM messages WHERE message_id = 'M1'"), "TRANSFER_QUEUE", "leitura sem o campo não apaga")
        self.assertEqual(sql(f"SELECT name FROM attendants WHERE workspace_id = '{WS}'"), "Ana Nova")
        run(UPSERT, OTHER, json.dumps([msg(human_user_id="U1", human_user_name="Outra Pessoa")]), "[]", "[]")
        self.assertEqual(sql("SELECT string_agg(workspace_id || ':' || name, ',' ORDER BY workspace_id) FROM attendants"), f"{WS}:Ana Nova,{OTHER}:Outra Pessoa")
        with self.assertRaises(PgError):
            sql(f"UPDATE messages SET notification_type = 'texto livre' WHERE message_id = 'M1'")

    def test_z_down_and_up(self):
        cols = "SELECT (SELECT count(*) FROM information_schema.columns WHERE table_name = 'messages' AND column_name = 'notification_type') || ':' || (to_regclass('attendants') IS NOT NULL)"
        self.assertEqual(sql(cols), "1:true")
        self.migrate("down", "--steps", str(len([p for p in (REPO / "db" / "migrations").glob("*.sql") if not p.name.endswith(".down.sql") and p.name >= "0015"])))
        self.assertEqual(sql(cols), "0:false")
        self.migrate("up")
        self.assertEqual(sql(cols), "1:true")


if __name__ == "__main__":
    unittest.main(verbosity=2)
