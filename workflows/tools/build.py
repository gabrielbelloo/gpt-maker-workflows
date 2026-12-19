"""Monta os workflows versionados a partir dos modelos.

Modelos: workflows/<modulo>/templates/<nome>.json. Qualquer texto
"@@include:<caminho relativo a workflows/>@@" vira o conteúdo do arquivo (usado
para embutir nos Code nodes o JavaScript testado em tests/workflows/).
"@@prompts@@" vira o registro JSON dos prompts versionados de workflows/prompts/
({tarefa: {versão: {instruction, schema}}}).
Saída: workflows/<modulo>/<nome>.json, sempre com active=false.

Uso: python -I workflows/tools/build.py [--check]
  --check: falha se algum JSON versionado estiver desatualizado em relação ao modelo.
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

WORKFLOWS = pathlib.Path(__file__).resolve().parents[1]
INCLUDE = re.compile(r"@@include:([A-Za-z0-9_./-]+)@@")
PROMPTS = "@@prompts@@"
VERSION_FILE = re.compile(r"^(v[0-9]+)\.md$")


def prompts_registry() -> str:
    registry: dict = {}
    for md in sorted((WORKFLOWS / "prompts").glob("*/v*.md")):
        match = VERSION_FILE.match(md.name)
        if not match:
            continue
        schema = md.with_name(f"{match.group(1)}.schema.json")
        if not schema.exists():
            sys.exit(f"prompt sem schema: {md.relative_to(WORKFLOWS)}")
        registry.setdefault(md.parent.name, {})[match.group(1)] = {
            "instruction": md.read_text(encoding="utf-8").replace("\r\n", "\n"),
            "schema": json.loads(schema.read_text(encoding="utf-8")),
        }
    return json.dumps(registry, ensure_ascii=False, sort_keys=True)


def expand(value, generated: dict):
    if isinstance(value, str):
        def repl(match):
            path = (WORKFLOWS / match.group(1)).resolve()
            if WORKFLOWS not in path.parents:
                sys.exit(f"include fora de workflows/: {match.group(1)}")
            if path in generated:  # workflow gerado nesta mesma execução (ex.: subworkflow embutido em teste)
                return generated[path]
            return path.read_text(encoding="utf-8").replace("\r\n", "\n")
        value = INCLUDE.sub(repl, value)
        return value.replace(PROMPTS, prompts_registry()) if PROMPTS in value else value
    if isinstance(value, list):
        return [expand(v, generated) for v in value]
    if isinstance(value, dict):
        return {k: expand(v, generated) for k, v in value.items()}
    return value


def render_all() -> dict:
    """Gera todos os workflows em memória, repetindo até estabilizar (includes entre workflows)."""
    templates = sorted(WORKFLOWS.glob("*/templates/*.json"))
    generated: dict = {}
    for _ in range(len(templates) + 1):
        previous = dict(generated)
        for template in templates:
            data = expand(json.loads(template.read_text(encoding="utf-8")), generated)
            data["active"] = False
            generated[(template.parent.parent / template.name).resolve()] = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        if generated == previous:
            return generated
    sys.exit("includes entre workflows não estabilizam (ciclo?)")


def build(check: bool) -> int:
    stale = 0
    for target, text in sorted(render_all().items()):
        current = target.read_text(encoding="utf-8").replace("\r\n", "\n") if target.exists() else None
        if current != text:
            stale += 1
            if check:
                print(f"desatualizado: {target.relative_to(WORKFLOWS)}")
            else:
                target.write_text(text, encoding="utf-8", newline="\n")
                print(f"gerado: {target.relative_to(WORKFLOWS)}")
    return stale


if __name__ == "__main__":
    check = "--check" in sys.argv
    stale = build(check)
    if check and stale:
        sys.exit(1)
    if not stale:
        print("tudo atualizado")
