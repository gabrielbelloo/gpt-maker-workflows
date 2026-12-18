"""Backup do gptm_intel e teste de restauração.

Uso (na raiz do repositório):
  python -I db/backup.py backup [--keep 14]
  python -I db/backup.py restore-test [ARQUIVO]

Destino: GPTM_BACKUP_DIR ou ../n8n-waha-local-backups/gptm_intel (fora dos repositórios).
Os arquivos podem conter dados pessoais: não versionar nem compartilhar.
O teste de restauração restaura num banco temporário, compara contagens por tabela
com o banco de origem e apaga o banco temporário.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import pathlib
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from pg import CONTAINER, SUPERUSER, PgError, load_env, psql, run_in_container  # noqa: E402

REPO = pathlib.Path(__file__).resolve().parent.parent
BACKUP_DIR = pathlib.Path(os.environ.get("GPTM_BACKUP_DIR", REPO.parent / "n8n-waha-local-backups" / "gptm_intel"))
RESTORE_DB = "gptm_intel_restore_test"


def backup(keep: int) -> pathlib.Path:
    env = load_env()
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = BACKUP_DIR / f"gptm_intel_{stamp}.dump"
    result = run_in_container(["pg_dump", "-h", "127.0.0.1", "-p", "5432", "-U", env["GPTM_DB_USER"],
                               "-d", env["GPTM_DB_NAME"], "-Fc"])
    if result.returncode != 0 or not result.stdout.startswith(b"PGDMP"):
        sys.exit("ERRO no pg_dump: " + result.stderr.decode(errors="replace").strip())
    partial = target.with_suffix(".partial")
    partial.write_bytes(result.stdout)
    partial.replace(target)
    dumps = sorted(BACKUP_DIR.glob("gptm_intel_*.dump"))
    for old in dumps[:-keep]:
        old.unlink()
    print(f"backup: {target.name} ({target.stat().st_size} bytes); mantidos {min(len(dumps), keep)}")
    return target


def counts(db: str | None, superuser: bool) -> dict[str, int]:
    tables = psql("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1;",
                  db=db, superuser=superuser).split()
    if not tables:
        return {}
    query = " UNION ALL ".join(f"SELECT '{t}', count(*) FROM public.\"{t}\"" for t in tables) + ";"
    rows = psql(query, db=db, superuser=superuser)
    return {name: int(n) for name, n in (line.split("|") for line in rows.splitlines() if line)}


def restore_test(path: pathlib.Path | None) -> None:
    if path is None:
        dumps = sorted(BACKUP_DIR.glob("gptm_intel_*.dump"))
        if not dumps:
            sys.exit("nenhum backup encontrado")
        path = dumps[-1]
    psql(f"DROP DATABASE IF EXISTS {RESTORE_DB}; CREATE DATABASE {RESTORE_DB};", db="postgres", superuser=True)
    try:
        result = subprocess.run(["docker", "exec", "-i", CONTAINER, "pg_restore", "-U", SUPERUSER,
                                 "-d", RESTORE_DB, "--no-owner", "--exit-on-error"],
                                input=path.read_bytes(), capture_output=True)
        if result.returncode != 0:
            sys.exit("ERRO no pg_restore: " + result.stderr.decode(errors="replace").strip())
        source, restored = counts(None, False), counts(RESTORE_DB, True)
        print(f"restauração de {path.name}: {len(restored)} tabelas")
        for table in sorted(set(source) | set(restored)):
            mark = "ok" if source.get(table) == restored.get(table) else "DIFERENTE"
            print(f"  {table}: origem={source.get(table)} restaurado={restored.get(table)} {mark}")
        if source != restored:
            sys.exit("ERRO: o backup restaurado não confere com a origem "
                     "(se o banco mudou depois do backup, gere um novo e repita)")
        print("restauração conferida")
    finally:
        psql(f"DROP DATABASE IF EXISTS {RESTORE_DB};", db="postgres", superuser=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["backup", "restore-test"])
    parser.add_argument("file", nargs="?")
    parser.add_argument("--keep", type=int, default=14)
    args = parser.parse_args()
    try:
        if args.command == "backup":
            backup(args.keep)
        else:
            restore_test(pathlib.Path(args.file) if args.file else None)
    except PgError as error:
        sys.exit(f"ERRO do Postgres: {error}")


if __name__ == "__main__":
    main()
