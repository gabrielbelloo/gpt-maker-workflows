"""Aplica um arquivo de db/seeds/ (idempotente) numa transação.

Uso: python -I db/seed.py 0001_sandbox_tenant.sql [--db NOME]
"""
from __future__ import annotations

import argparse
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from pg import PgError, psql  # noqa: E402

SEEDS = pathlib.Path(__file__).resolve().parent / "seeds"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("file")
    parser.add_argument("--db")
    args = parser.parse_args()
    path = (SEEDS / args.file).resolve()
    if path.parent != SEEDS or not path.is_file():
        sys.exit(f"seed inexistente: {args.file}")
    try:
        psql("BEGIN;\n" + path.read_text(encoding="utf-8") + "\nCOMMIT;\n", db=args.db)
    except PgError as error:
        sys.exit(f"ERRO do Postgres: {error}")
    print(f"{path.name}: aplicado")


if __name__ == "__main__":
    main()
