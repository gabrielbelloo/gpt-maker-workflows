"""Testes da migração 0001_core_base, do seed do sandbox e do executor de migrações.

Tipo: integração local (Postgres de desenvolvimento), banco descartável gptm_intel_test.
Uso: python -I tests/db/test_core_base.py
"""
from __future__ import annotations

import pathlib
import subprocess
import sys
import unittest

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
import migrate  # noqa: E402
from pg import PgError, psql  # noqa: E402

TEST_DB = "gptm_intel_test"
WS = "3FD62463B3B6203B7502DAA342B74000"
OTHER_WS = "WS_FICTICIO_OUTRO_CLIENTE"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", *args, "--db", TEST_DB], cwd=REPO,
                          capture_output=True, text=True, encoding="utf-8")


def sql(query: str) -> str:
    return psql(query, db=TEST_DB).strip()


class CoreBaseTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB}; CREATE DATABASE {TEST_DB} OWNER gptm_intel; "
             f"REVOKE CONNECT ON DATABASE {TEST_DB} FROM PUBLIC;", db="postgres", superuser=True)
        for args in (("db/migrate.py", "up"), ("db/seed.py", "0001_sandbox_tenant.sql")):
            result = run(*args)
            assert result.returncode == 0, result.stderr

    @classmethod
    def tearDownClass(cls):
        psql(f"DROP DATABASE IF EXISTS {TEST_DB};", db="postgres", superuser=True)

    def assertRejected(self, query: str, fragment: str):
        with self.assertRaises(PgError) as ctx:
            sql(query)
        self.assertIn(fragment, str(ctx.exception))

    # Caminho feliz e reprocessamento
    def test_seed_is_idempotent(self):
        self.assertEqual(run("db/seed.py", "0001_sandbox_tenant.sql").returncode, 0)
        self.assertEqual(sql("SELECT count(*) FROM tenants"), "1")
        self.assertEqual(sql("SELECT count(*) FROM tenant_configs WHERE active"), "1")
        self.assertEqual(sql(f"SELECT role FROM agents WHERE workspace_id = '{WS}'"), "analyst")

    def test_up_twice_does_nothing(self):
        result = run("db/migrate.py", "up")
        self.assertEqual(result.returncode, 0)
        self.assertIn("nada a aplicar", result.stdout)

    # Dados incompletos/nulos
    def test_config_requires_top_level_keys(self):
        self.assertRejected(
            f"INSERT INTO tenant_configs (workspace_id, version, config, created_by) "
            f"VALUES ('{WS}', 99, '{{\"shadow_mode\": true}}', 'teste')", "check constraint")

    def test_config_must_be_object(self):
        self.assertRejected(
            f"INSERT INTO tenant_configs (workspace_id, version, config, created_by) "
            f"VALUES ('{WS}', 98, '[]', 'teste')", "check constraint")

    def test_failure_requires_valid_class(self):
        self.assertRejected(
            "INSERT INTO processing_failures (workflow, error_class, error_message) VALUES ('w', 'x', 'e')",
            "check constraint")

    def test_failure_without_tenant_is_allowed(self):
        sql("BEGIN; INSERT INTO processing_failures (workflow, error_class, error_message) "
            "VALUES ('GPTM | CORE | INGESTAO | WEBHOOK', 'permanent', 'segredo inválido'); ROLLBACK;")

    # Duplicidade
    def test_only_one_active_config(self):
        self.assertRejected(
            f"INSERT INTO tenant_configs (workspace_id, version, config, active, created_by) "
            f"SELECT workspace_id, 2, config, true, 'teste' FROM tenant_configs WHERE workspace_id = '{WS}'",
            "tenant_configs_one_active")

    def test_duplicate_agent_rejected(self):
        self.assertRejected(
            f"INSERT INTO agents (workspace_id, agent_id, name) "
            f"VALUES ('{WS}', '3FD7854EF6F140CDD83C36C26FA740BB', 'dup')", "agents_pkey")

    def test_invalid_role_rejected(self):
        self.assertRejected(
            f"INSERT INTO agents (workspace_id, agent_id, name, role) VALUES ('{WS}', 'A1', 'x', 'boss')",
            "check constraint")

    # Isolamento entre workspaces
    def test_agent_of_unknown_tenant_rejected(self):
        self.assertRejected(
            f"INSERT INTO agents (workspace_id, agent_id, name) VALUES ('{OTHER_WS}', 'A1', 'x')",
            "foreign key")

    def test_same_agent_id_in_two_tenants_is_isolated(self):
        sql(f"BEGIN; INSERT INTO tenants (workspace_id, name) VALUES ('{OTHER_WS}', 'Outro (fictício)'); "
            f"INSERT INTO agents (workspace_id, agent_id, name) "
            f"VALUES ('{OTHER_WS}', '3FD7854EF6F140CDD83C36C26FA740BB', 'mesmo id'); ROLLBACK;")

    def test_business_tables_keyed_by_workspace(self):
        rows = sql("SELECT DISTINCT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid "
                   "JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0] "
                   "WHERE (i.indisprimary OR i.indisunique) AND a.attname = 'workspace_id' AND a.attnotnull ORDER BY 1").split()
        tables = sql("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1").split()
        # Toda tabela, exceto as operacionais/técnicas, tem workspace_id NOT NULL abrindo a chave primária ou única.
        self.assertEqual(rows, [t for t in tables if t not in ("maintenance_runs", "processing_failures", "schema_migrations")])

    # Reversão e integridade do executor
    def test_drift_blocks_up(self):
        sql("UPDATE schema_migrations SET checksum = 'alterado' WHERE version = 1")
        try:
            result = run("db/migrate.py", "up")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("arquivo alterado", result.stderr)
        finally:
            digest = migrate.checksum(REPO / "db" / "migrations" / "0001_core_base.sql")
            sql(f"UPDATE schema_migrations SET checksum = '{digest}' WHERE version = 1")
        self.assertEqual(run("db/migrate.py", "up").returncode, 0)


class DownUpTest(unittest.TestCase):
    """Reversão completa em banco separado para não interferir nos demais testes."""
    DB = "gptm_intel_test_down"

    def test_down_then_up(self):
        psql(f"DROP DATABASE IF EXISTS {self.DB}; CREATE DATABASE {self.DB} OWNER gptm_intel;",
             db="postgres", superuser=True)
        try:
            def go(*args):
                return subprocess.run([sys.executable, "-I", *args, "--db", self.DB], cwd=REPO,
                                      capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(go("db/migrate.py", "up").returncode, 0)
            steps = str(sum(1 for f in (REPO / "db" / "migrations").glob("*.sql") if not f.name.endswith(".down.sql")))
            self.assertEqual(go("db/migrate.py", "down", "--steps", steps).returncode, 0)
            left = psql("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
                        db=self.DB).split()
            self.assertEqual(left, ["schema_migrations"])
            self.assertEqual(go("db/migrate.py", "up").returncode, 0)
        finally:
            psql(f"DROP DATABASE IF EXISTS {self.DB};", db="postgres", superuser=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
