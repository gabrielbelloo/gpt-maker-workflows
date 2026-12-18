"""Cria ou atualiza as credenciais do projeto no n8n local (idempotente, IDs fixos).

Os valores vêm do .env deste repositório e vão ao container pelo stdin; o arquivo
temporário no container é apagado em seguida. Nada é impresso além de nomes e IDs.

Uso: python -I workflows/tools/import_credentials.py
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "db"))
from pg import load_env  # noqa: E402

CONTAINER = "n8n-waha-local-n8n-1"

# id fixo (16 caracteres) para os workflows versionados referenciarem a credencial.
CREDENTIALS = [
    {"id": "gptmSandboxGptMk", "name": "GPTM | GPT Maker | sandbox", "type": "gptMakerApi",
     "data": lambda env: {"apiToken": env["GPTMAKER_API_TOKEN"]}},
    {"id": "gptmIntelPgCred1", "name": "GPTM | Postgres | gptm_intel", "type": "postgres",
     "data": lambda env: {"host": "postgres", "port": 5432, "database": env["GPTM_DB_NAME"],
                          "user": env["GPTM_DB_USER"], "password": env["GPTM_DB_PASSWORD"],
                          "ssl": "disable", "allowUnauthorizedCerts": False, "maxConnections": 10}},
]


def main():
    env = load_env()
    payload = json.dumps([{"id": c["id"], "name": c["name"], "type": c["type"], "data": c["data"](env)}
                          for c in CREDENTIALS])
    script = ("umask 077; f=$(mktemp); cat > \"$f\"; "
              "n8n import:credentials --input=\"$f\" >/tmp/gptm-import.log 2>&1; rc=$?; "
              "rm -f \"$f\"; grep -iE 'error|imported' /tmp/gptm-import.log | grep -v debug | tail -3; "
              "rm -f /tmp/gptm-import.log; exit $rc")
    result = subprocess.run(["docker", "exec", "-i", "-u", "node", CONTAINER, "sh", "-c", script],
                            input=payload, capture_output=True, text=True, encoding="utf-8")
    del payload
    if result.returncode != 0:
        sys.exit("ERRO ao importar credenciais:\n" + result.stdout[-500:] + result.stderr[-500:])
    for c in CREDENTIALS:
        print(f"credencial: {c['name']} ({c['type']}, id {c['id']})")


if __name__ == "__main__":
    main()
