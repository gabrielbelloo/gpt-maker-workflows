"""Amostras reais de webhooks do GPT Maker → fixtures anonimizadas + comparação com o contrato (2.8, skill webhook-contract-validation).

Lê os eventos brutos que a ingestão guardou em inbound_events (inclusive os recusados), anonimiza dados pessoais e grava
tests/fixtures/webhooks/real/<evento>/NNN.json. Imprime, por evento, os campos vistos (tipos, presença) contra os campos de
referência do WEBHOOK_CATALOG. Só lê o banco local; não chama serviço externo.

Uso: python -I tests/tools/webhook_samples.py --since 2026-12-22T00:00:00Z [--workspace WS] [--write]
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT = REPO / "tests" / "fixtures" / "webhooks" / "real"

# Campos de referência (prompt mestre, WEBHOOK_CATALOG): o que se espera ver em cada evento.
REFERENCE = {
    "onNewMessage": ["date", "images", "role", "fromAd", "documents", "contactName", "channel", "messageId", "contextId", "videos",
                     "message", "assistantId", "referral", "audios", "contactPhone"],
    "onLackKnowLedge": ["assistantId", "question", "channel", "contextId"],
    "onFirstInteraction": ["agentId", "interactionId", "protocol", "name", "recipient", "channel", "contextId", "channelId"],
    "onStartInteraction": ["agentId", "interactionId", "protocol", "name", "recipient", "channel", "contextId", "channelId"],
    "onTransfer": ["summary", "agentId", "name", "recipient", "channel", "contextId", "channelId"],
    "onFinishInteraction": ["agentTransferAt", "interactionId", "agentId", "humanEmail", "observation", "channel", "humanParticipated",
                            "contextId", "humanName", "protocol", "transferAt", "startAt", "finishAt", "humanId", "name", "recipient",
                            "categorizedBy", "category", "workspaceId"],
}

# Chaves com dado pessoal ou texto livre: o valor é trocado por um marcador do mesmo tipo.
TEXT_KEYS = {"message", "question", "summary", "observation", "text", "caption"}
NAME_KEYS = {"contactName", "name", "humanName", "usernameAccount", "pushName", "senderName"}
PHONE_KEYS = {"contactPhone", "recipient", "phone", "whatsappPhone"}
EMAIL_KEYS = {"humanEmail", "email", "contactEmail"}
MEDIA_KEYS = {"images", "audios", "documents", "videos", "media", "url", "fileUrl", "mediaUrl"}
PHONE_RE = re.compile(r"\+?\d[\d\s().-]{8,}\d")
ISO_RE = re.compile(r"\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?")
# Identificadores internos do GPT Maker (sem dado pessoal): ficam como vieram.
ID_KEYS = {"messageId", "assistantId", "agentId", "interactionId", "channelId", "workspaceId", "humanId", "protocol"}
CONTEXT_KEYS = {"contextId", "chatId"}
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


def _mask_str(s: str) -> str:
    s = EMAIL_RE.sub("pessoa@exemplo.test", s)
    return PHONE_RE.sub(lambda m: "+55" + "0" * max(10, len(re.sub(r"\D", "", m.group())) - 2), s)


def anonymize(value, key: str | None = None):
    """Devolve uma cópia sem dados pessoais. Mantém estrutura, tipos, IDs internos, datas e enums."""
    if isinstance(value, dict):
        return {k: anonymize(v, k) for k, v in value.items()}
    if isinstance(value, list):
        if key in MEDIA_KEYS:
            return [anonymize(v, "url" if isinstance(v, str) else key) for v in value]
        return [anonymize(v, key) for v in value]
    if not isinstance(value, str) or value == "":
        return value
    if key in ID_KEYS or ISO_RE.fullmatch(value):
        return value
    if key in TEXT_KEYS:
        return f"<texto anonimizado: {len(value)} caracteres>"
    if key in NAME_KEYS:
        return "Pessoa Ficticia"
    if key in EMAIL_KEYS:
        return "pessoa@exemplo.test"
    if key in PHONE_KEYS:
        digits = re.sub(r"\D", "", value)
        return ("+" if value.startswith("+") else "") + "55" + "0" * max(10, len(digits) - 2) if digits else "<anonimizado>"
    if key in MEDIA_KEYS:
        return "https://exemplo.test/anexo" + (pathlib.PurePosixPath(value.split("?")[0]).suffix[:8] if "." in value[-8:] else "")
    if key in CONTEXT_KEYS:
        # WhatsApp: "<id do canal>-<telefone>" (amostra real de 2026-12-22); o id do canal fica, o telefone não.
        head, sep, tail = value.rpartition("-")
        if sep and re.fullmatch(r"\d{8,15}", tail):
            return f"{head}-55" + "0" * (len(tail) - 2)
        return _mask_str(value)
    return _mask_str(value)


def type_name(v) -> str:
    return "null" if v is None else {bool: "bool", int: "number", float: "number", str: "string", list: "array", dict: "object"}[type(v)]


def compare(event: str, payloads: list[dict]) -> list[str]:
    """Linhas Markdown: campo, tipos vistos, presença, situação frente à referência."""
    ref = REFERENCE.get(event, [])
    seen: dict[str, dict] = {}
    for p in payloads:
        for k, v in p.items():
            s = seen.setdefault(k, {"types": set(), "count": 0, "empty": 0})
            s["types"].add(type_name(v))
            s["count"] += 1
            s["empty"] += v in (None, "", [], {})
    lines = [f"### {event} — {len(payloads)} amostra(s)", "", "| Campo | Tipos | Presente | Vazio | Referência |", "|---|---|---|---|---|"]
    for k in sorted(set(seen) | set(ref)):
        s = seen.get(k)
        status = "esperado" if k in ref else "novo (fora da referência)"
        if not s:
            lines.append(f"| `{k}` | — | 0/{len(payloads)} | — | ausente nas amostras |")
        else:
            lines.append(f"| `{k}` | {', '.join(sorted(s['types']))} | {s['count']}/{len(payloads)} | {s['empty']} | {status} |")
    return lines + [""]


def load(since: str, workspace: str | None) -> list[dict]:
    sys.path.insert(0, str(REPO / "db"))
    from pg import psql  # noqa: E402
    if not re.fullmatch(r"[0-9T:.+\-Z ]{10,40}", since) or (workspace and not re.fullmatch(r"[A-Za-z0-9]{1,64}", workspace)):
        raise SystemExit("parâmetro inválido")
    where = f"received_at >= '{since}'::timestamptz AND purged_at IS NULL" + (f" AND workspace_id = '{workspace}'" if workspace else "")
    out = psql("SELECT coalesce(json_agg(json_build_object('event_type', event_type, 'status', status, 'payload', payload, "
               "'header_names', coalesce(headers->'names', '[]'::jsonb)) ORDER BY id), '[]') "
               f"FROM inbound_events WHERE {where};")
    return json.loads(out.strip() or "[]")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", required=True)
    ap.add_argument("--workspace")
    ap.add_argument("--write", action="store_true", help="grava as fixtures anonimizadas")
    args = ap.parse_args()
    by_event: dict[str, list[dict]] = {}
    for row in load(args.since, args.workspace):
        if isinstance(row.get("payload"), dict):
            by_event.setdefault(row["event_type"] or "desconhecido", []).append(row)
    for event, rows in sorted(by_event.items()):
        print("\n".join(compare(event, [r["payload"] for r in rows])))
        if args.write:
            d = OUT / re.sub(r"[^A-Za-z]", "", event)
            d.mkdir(parents=True, exist_ok=True)
            for n, r in enumerate(rows, 1):
                doc = {"_meta": {"status": r["status"], "header_names": sorted(r.get("header_names") or [])}, "payload": anonymize(r["payload"])}
                (d / f"{n:03d}.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    if not by_event:
        print("Nenhum evento no período.")


if __name__ == "__main__":
    main()
