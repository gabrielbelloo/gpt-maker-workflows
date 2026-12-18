"""Migrações versionadas do banco gptm_intel.

Uso (na raiz do repositório):
  python -I db/migrate.py status [--db NOME]
  python -I db/migrate.py up [--db NOME]
  python -I db/migrate.py down [--steps N] [--db NOME]

Arquivos: db/migrations/NNNN_descricao.sql e NNNN_descricao.down.sql (reversão).
Cada migração roda numa transação única junto com o registro em schema_migrations.
Uma migração aplicada cujo arquivo mudou (checksum) bloqueia novas aplicações.
"""
from __future__ import annotations

import argparse
import hashlib
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from pg import PgError, psql  # noqa: E402

MIGRATIONS = pathlib.Path(__file__).resolve().parent / "migrations"
NAME = re.compile(r"^(\d{4})_([a-z0-9_]+)\.sql$")

BOOTSTRAP = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    version    integer PRIMARY KEY,
    name       text        NOT NULL,
    checksum   text        NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
);
"""


def files() -> list[tuple[int, str, pathlib.Path, pathlib.Path]]:
    found = []
    for path in sorted(MIGRATIONS.glob("*.sql")):
        if path.name.endswith(".down.sql"):
            continue
        match = NAME.match(path.name)
        if not match:
            sys.exit(f"nome de migração inválido: {path.name}")
        down = path.with_name(path.stem + ".down.sql")
        if not down.exists():
            sys.exit(f"migração sem reversão: {path.name}")
        found.append((int(match.group(1)), match.group(2), path, down))
    versions = [f[0] for f in found]
    if len(set(versions)) != len(versions):
        sys.exit("versões de migração repetidas")
    return found


def checksum(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def applied(db: str | None) -> dict[int, tuple[str, str]]:
    psql(BOOTSTRAP, db=db)
    rows = psql("SELECT version, name, checksum FROM schema_migrations ORDER BY version;", db=db)
    result = {}
    for line in rows.splitlines():
        if line:
            version, name, digest = line.split("|")
            result[int(version)] = (name, digest)
    return result


def check_drift(found, done) -> list[str]:
    problems = []
    on_disk = {v: (n, p) for v, n, p, _ in found}
    for version, (name, digest) in done.items():
        if version not in on_disk:
            problems.append(f"{version:04d}_{name}: aplicada, mas o arquivo não existe")
        elif checksum(on_disk[version][1]) != digest:
            problems.append(f"{version:04d}_{name}: arquivo alterado depois de aplicado")
    return problems


def literal(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def cmd_status(db):
    found, done = files(), applied(db)
    for version, name, path, _ in found:
        state = "aplicada" if version in done else "pendente"
        print(f"{version:04d}_{name}: {state}")
    for problem in check_drift(found, done):
        print("ERRO:", problem)


def cmd_up(db):
    found, done = files(), applied(db)
    problems = check_drift(found, done)
    if problems:
        sys.exit("ERRO: " + "; ".join(problems))
    pending = [f for f in found if f[0] not in done]
    if not pending:
        print("nada a aplicar")
    for version, name, path, _ in pending:
        sql = path.read_text(encoding="utf-8")
        record = (f"\nINSERT INTO schema_migrations (version, name, checksum) VALUES "
                  f"({version}, {literal(name)}, {literal(checksum(path))});\n")
        psql("BEGIN;\n" + sql + record + "COMMIT;\n", db=db)
        print(f"{version:04d}_{name}: aplicada")


def cmd_down(db, steps):
    found, done = files(), applied(db)
    by_version = {v: (n, d) for v, n, _, d in found}
    for version in sorted(done, reverse=True)[:steps]:
        if version not in by_version:
            sys.exit(f"ERRO: {version:04d} sem arquivo de reversão")
        name, down = by_version[version]
        sql = down.read_text(encoding="utf-8")
        psql(f"BEGIN;\n{sql}\nDELETE FROM schema_migrations WHERE version = {version};\nCOMMIT;\n", db=db)
        print(f"{version:04d}_{name}: revertida")


def main():
    parser = argparse.ArgumentParser(description="Migrações do gptm_intel")
    parser.add_argument("command", choices=["status", "up", "down"])
    parser.add_argument("--db", help="banco alvo (padrão: GPTM_DB_NAME do .env)")
    parser.add_argument("--steps", type=int, default=1)
    args = parser.parse_args()
    try:
        if args.command == "status":
            cmd_status(args.db)
        elif args.command == "up":
            cmd_up(args.db)
        else:
            cmd_down(args.db, args.steps)
    except PgError as error:
        sys.exit(f"ERRO do Postgres: {error}")


if __name__ == "__main__":
    main()
