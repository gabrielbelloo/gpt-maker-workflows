"""Monta os workflows versionados a partir dos modelos.

Modelos: workflows/<modulo>/templates/<nome>.json. Qualquer texto
"@@include:<caminho relativo a workflows/>@@" vira o conteúdo do arquivo (usado
para embutir nos Code nodes o JavaScript testado em tests/workflows/).
"@@prompts@@" vira o registro JSON dos prompts versionados de workflows/prompts/
({tarefa: {versão: {instruction, schema}}}).
"@@include-google-falso:<caminho>@@" (só em testes) embute um workflow gerado trocando cada node
HTTP do Google Sheets pelo GPTM | CORE | TESTES | GOOGLE FALSO: o teste roda o mesmo workflow
versionado, sem rede e sem credencial.
"@@include-cliente-falso:<caminho>@@" (só em testes) faz o mesmo com cada chamada ao GPTM | CORE | GPTMAKER | CLIENTE,
trocada pelo GPTM | CORE | TESTES | CLIENTE FALSO.
"@@include-web-falso:<caminho>@@" (só em testes) faz o mesmo com cada node HTTP que lê página pública (url $json.web_url),
trocado pelo GPTM | CORE | TESTES | WEB FALSO.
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
FAKE_INCLUDE = re.compile(r"@@include-google-falso:([A-Za-z0-9_./-]+)@@")
FAKE_GOOGLE = (WORKFLOWS / "core" / "gptm-core-testes-google-falso.json").resolve()
GOOGLE_HOST = "sheets.googleapis.com"
CLIENT_INCLUDE = re.compile(r"@@include-cliente-falso:([A-Za-z0-9_./-]+)@@")
FAKE_CLIENT = (WORKFLOWS / "core" / "gptm-core-testes-cliente-falso.json").resolve()
CLIENT_ID = "gptmCoreGptmCli1"
WEB_INCLUDE = re.compile(r"@@include-web-falso:([A-Za-z0-9_./-]+)@@")
FAKE_WEB = (WORKFLOWS / "core" / "gptm-core-testes-web-falso.json").resolve()
WEB_URL = "={{ $json.web_url }}"
PENDING = '{"nodes": []}'  # workflow ainda não gerado nesta passada; some quando a geração estabiliza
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


def embedded(fake: str, mode: str) -> dict:
    return {"source": "parameter", "workflowJson": fake, "mode": mode, "options": {"waitForSubWorkflow": True}}


def with_fake_client(text: str, fake: str) -> str:
    data = json.loads(text)
    for node in data["nodes"]:
        params = node.get("parameters", {})
        if isinstance(params.get("workflowId"), dict) and params["workflowId"].get("value") == CLIENT_ID:
            node["parameters"] = embedded(fake, params.get("mode", "each"))
        elif params.get("source") == "parameter":
            params["workflowJson"] = with_fake_client(params["workflowJson"], fake)
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def with_fake_google(text: str, fake: str) -> str:
    data = json.loads(text)
    for node in data["nodes"]:
        params = node.get("parameters", {})
        if node["type"] == "n8n-nodes-base.httpRequest" and GOOGLE_HOST in params.get("url", ""):
            node.pop("credentials", None)
            node.update(type="n8n-nodes-base.executeWorkflow", typeVersion=1.2,
                        parameters=embedded(fake, "once"))
        elif params.get("source") == "parameter":
            params["workflowJson"] = with_fake_google(params["workflowJson"], fake)
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def with_fake_web(text: str, fake: str) -> str:
    data = json.loads(text)
    for node in data["nodes"]:
        params = node.get("parameters", {})
        if node["type"] == "n8n-nodes-base.httpRequest" and params.get("url") == WEB_URL:
            node.update(type="n8n-nodes-base.executeWorkflow", typeVersion=1.2, parameters=embedded(fake, "once"))
        elif params.get("source") == "parameter":
            params["workflowJson"] = with_fake_web(params["workflowJson"], fake)
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def expand(value, generated: dict):
    if isinstance(value, str):
        def repl(match):
            path = (WORKFLOWS / match.group(1)).resolve()
            if WORKFLOWS not in path.parents:
                sys.exit(f"include fora de workflows/: {match.group(1)}")
            if path in generated:  # workflow gerado nesta mesma execução (ex.: subworkflow embutido em teste)
                return generated[path]
            if (path.parent / "templates" / path.name).exists():
                return PENDING
            return path.read_text(encoding="utf-8").replace("\r\n", "\n")
        value = INCLUDE.sub(repl, value)
        value = FAKE_INCLUDE.sub(lambda m: with_fake_google(generated.get((WORKFLOWS / m.group(1)).resolve(), PENDING),
                                                            generated.get(FAKE_GOOGLE, PENDING)), value)
        value = CLIENT_INCLUDE.sub(lambda m: with_fake_client(generated.get((WORKFLOWS / m.group(1)).resolve(), PENDING),
                                                              generated.get(FAKE_CLIENT, PENDING)), value)
        value = WEB_INCLUDE.sub(lambda m: with_fake_web(generated.get((WORKFLOWS / m.group(1)).resolve(), PENDING),
                                                        generated.get(FAKE_WEB, PENDING)), value)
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
            for template in templates:  # teste com serviço falso nunca pode levar a chamada real
                if CLIENT_INCLUDE.search(template.read_text(encoding="utf-8")) and CLIENT_ID in generated[(template.parent.parent / template.name).resolve()]:
                    sys.exit(f"cliente real da API em teste com cliente falso: {template.name}")
                if FAKE_INCLUDE.search(template.read_text(encoding="utf-8")) and GOOGLE_HOST in generated[(template.parent.parent / template.name).resolve()]:
                    sys.exit(f"node HTTP do Google em teste com Google falso: {template.name}")
                if WEB_INCLUDE.search(template.read_text(encoding="utf-8")) and WEB_URL in generated[(template.parent.parent / template.name).resolve()]:
                    sys.exit(f"node HTTP de página pública em teste com site falso: {template.name}")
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
