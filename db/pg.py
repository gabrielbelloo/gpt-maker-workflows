"""Acesso ao PostgreSQL do projeto via `docker exec` no container da stack.

O psql roda dentro do container; a senha vai pela variável de ambiente
PGPASSWORD do processo (`docker exec -e PGPASSWORD`), nunca pela linha de comando.
"""
from __future__ import annotations

import os
import pathlib
import subprocess
import sys

# Console do Windows usa cp1252; as mensagens dos scripts são em português.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

REPO = pathlib.Path(__file__).resolve().parent.parent
CONTAINER = os.environ.get("GPTM_DB_CONTAINER", "n8n-waha-local-postgres-1")
SUPERUSER = os.environ.get("GPTM_DB_SUPERUSER", "postgresql")


def load_env() -> dict[str, str]:
    env = {}
    for line in (REPO / ".env").read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            env[key.strip()] = value.strip().strip('"').strip("'")
    return env


class PgError(RuntimeError):
    pass


def psql(sql: str, *, db: str | None = None, superuser: bool = False, tuples: bool = True) -> str:
    """Executa SQL (stdin) e devolve a saída. Erro do psql vira PgError."""
    env = load_env()
    database = db or env["GPTM_DB_NAME"]
    args = ["docker", "exec", "-i"]
    proc_env = dict(os.environ)
    if superuser:
        args += [CONTAINER, "psql", "-U", SUPERUSER]
    else:
        proc_env["PGPASSWORD"] = env["GPTM_DB_PASSWORD"]
        args += ["-e", "PGPASSWORD", CONTAINER, "psql", "-h", "127.0.0.1", "-p", "5432", "-U", env["GPTM_DB_USER"]]
    args += ["-d", database, "-X", "-q", "-v", "ON_ERROR_STOP=1"]
    if tuples:
        args += ["-A", "-t", "-F", "|"]
    result = subprocess.run(args, input=sql, capture_output=True, text=True, encoding="utf-8", env=proc_env)
    if result.returncode != 0:
        raise PgError(result.stderr.strip())
    return result.stdout


def run_in_container(args: list[str], *, superuser: bool = False) -> subprocess.CompletedProcess:
    env = load_env()
    proc_env = dict(os.environ)
    base = ["docker", "exec"]
    if not superuser:
        proc_env["PGPASSWORD"] = env["GPTM_DB_PASSWORD"]
        base += ["-e", "PGPASSWORD"]
    return subprocess.run(base + [CONTAINER] + args, capture_output=True, env=proc_env)
