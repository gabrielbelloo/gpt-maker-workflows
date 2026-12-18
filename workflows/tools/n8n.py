"""Importa workflows versionados no n8n local e executa workflows de teste.

Uso:
  python -I workflows/tools/n8n.py import workflows/core/<arquivo>.json [...]
  python -I workflows/tools/n8n.py run <workflow_id>

A importação passa o JSON pelo stdin do container (sem credenciais: os workflows só
referenciam credenciais por ID). A execução usa `n8n execute --rawOutput` e imprime
a saída JSON do último node.
"""
from __future__ import annotations

import json
import pathlib
import re
import subprocess
import sys

CONTAINER = "n8n-waha-local-n8n-1"
QUIET = ["-e", "N8N_LOG_LEVEL=error", "-e", "N8N_RUNNERS_BROKER_PORT=5691"]


def docker(script: str, stdin: str | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", "exec", "-i", "-u", "node", *QUIET, CONTAINER, "sh", "-c", script],
                          input=stdin, capture_output=True, text=True, encoding="utf-8")


def import_workflows(paths: list[str]) -> None:
    for name in paths:
        path = pathlib.Path(name)
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("active"):
            sys.exit(f"{path}: arquivo versionado precisa ter active=false")
        script = ('f=$(mktemp); l=$(mktemp); cat > "$f"; n8n import:workflow --input="$f" > "$l" 2>&1; rc=$?; '
                  'grep -iE "error|import" "$l" | tail -3; rm -f "$f" "$l"; exit $rc')
        result = docker(script, json.dumps(data))
        if result.returncode != 0 or "error" in result.stdout.lower():
            sys.exit(f"ERRO ao importar {path}:\n{result.stdout}{result.stderr}")
        print(f"importado: {data['name']} (id {data['id']})")


# O community node do WAHA (instalado pelo usuário) escreve blocos de log no stdout do CLI.
WAHA_LOG = re.compile(r"^\[\d\d:\d\d:\d\d\.\d{3}\] INFO \(\d+\): Skipping operation\n    operation: \{\n(?:      .*\n)*?    \}\n?",
                      re.MULTILINE)


# O `n8n execute` do 3.6.6 não devolve os dados da execução; eles são lidos (somente leitura)
# do banco interno do n8n: última execução do workflow, saída do último node executado.
READ_LAST = r"""
const { DatabaseSync } = require('node:sqlite');
const { parse } = require('/usr/local/lib/node_modules/n8n/node_modules/.pnpm/flatted@3.4.2/node_modules/flatted');
const db = new DatabaseSync('/home/node/.n8n/database.sqlite', { readOnly: true });
const row = db.prepare(`SELECT e.id, e.status, d.data FROM execution_entity e JOIN execution_data d ON d.executionId = e.id
  WHERE e.workflowId = ? AND e.mode = 'cli' ORDER BY e.id DESC LIMIT 1`).get(process.argv[2]);
if (!row) { console.log(JSON.stringify({ error: 'sem execução' })); process.exit(0); }
const run = parse(row.data).resultData;
const last = run.lastNodeExecuted;
const out = (run.runData[last] || []).at(-1);
const items = out && out.data && out.data.main && out.data.main[0] ? out.data.main[0].map((i) => i.json) : [];
console.log(JSON.stringify({ execution_id: row.id, status: row.status, last_node: last, error: run.error ? run.error.message : null, items }));
"""


def run(workflow_id: str) -> None:
    result = docker(f"n8n execute --id={workflow_id}")
    if result.returncode != 0:
        tail = WAHA_LOG.sub("", result.stdout.replace("\r\n", "\n"))[-2000:]
        print(f"AVISO: execução não terminou com sucesso (código {result.returncode}):\n{tail}")
    read = docker(f"node - {workflow_id}", READ_LAST)
    if read.returncode != 0:
        sys.exit(f"ERRO ao ler a execução:\n{read.stderr[-2000:]}")
    print(json.dumps(json.loads(read.stdout.strip().splitlines()[-1]), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if len(sys.argv) >= 3 and sys.argv[1] == "import":
        import_workflows(sys.argv[2:])
    elif len(sys.argv) == 3 and sys.argv[1] == "run":
        run(sys.argv[2])
    else:
        sys.exit(__doc__)
