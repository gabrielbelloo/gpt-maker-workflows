"""PoC: GPT Maker como provedor de IA (agente analista) — benchmark de modelos.

Uso (a partir da raiz do repositório):
    python -I tests/poc/analyst-benchmark/benchmark.py setup
    python -I tests/poc/analyst-benchmark/benchmark.py run MODEL [MODEL ...]
    python -I tests/poc/analyst-benchmark/benchmark.py credits

Efeitos externos (autorizados pelo usuário em 2026-12-17, Grill R5-Q2):
  - setup: cria UM agente de teste no workspace sandbox e ajusta suas configurações.
  - run:   altera o modelo (prefferModel) desse agente e chama /conversation com conversas fictícias
           (cada chamada cria um chat do tipo API com contextId prefixado "gptm-analyst-poc-").
Nunca toca em outros agentes. O token é lido do .env e nunca é impresso.
"""
import json, re, sys, time, pathlib, datetime, urllib.request, urllib.error

ROOT = pathlib.Path(__file__).resolve().parents[3]
HERE = pathlib.Path(__file__).resolve().parent
STATE = HERE / "state.json"          # id do agente de teste (sem segredos)
RESULTS = HERE / "results.jsonl"     # uma linha por chamada
WORKSPACE_ID = "3FD62463B3B6203B7502DAA342B74000"   # sandbox (Grill R5-Q1)
AGENT_NAME = "GPTM | ANALISTA | POC"
BEHAVIOR = (
    "Você é um analista de dados. Cada mensagem traz uma tarefa e uma conversa a analisar. "
    "Siga exatamente a tarefa e responda somente com o JSON pedido: sem saudação, sem explicações, "
    "sem blocos de código. Nunca invente informações que não estejam na conversa."
)

def token():
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("GPTMAKER_API_TOKEN="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit("GPTMAKER_API_TOKEN ausente")

TOKEN = token()

def call(method, path, body=None, timeout=180):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request("https://api.gptmaker.ai" + path, data=data, method=method, headers={
        "Authorization": "Bearer " + TOKEN, "Content-Type": "application/json",
        "Accept": "application/json", "User-Agent": "gptm-poc/0.1"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw, status = r.read().decode("utf-8"), r.status
    except urllib.error.HTTPError as e:
        raw, status = e.read().decode("utf-8", "replace"), e.code
    except Exception as e:  # timeout, rede
        raw, status = json.dumps({"error": type(e).__name__ + ": " + str(e)}), 0
    ms = int((time.time() - t0) * 1000)
    try:
        payload = json.loads(raw) if raw else None
    except Exception:
        payload = raw
    return status, payload, ms

def agent_id():
    return json.loads(STATE.read_text(encoding="utf-8"))["agent_id"]

SETTINGS_OVERRIDE = {
    "enabledHumanTransfer": False, "enabledReminder": False, "splitMessages": False,
    "enabledEmoji": False, "limitSubjects": False, "messageGroupingTime": "NO_GROUP",
}

def setup():
    if STATE.exists():
        print("agente já criado:", agent_id()); return
    body = {"name": AGENT_NAME, "behavior": BEHAVIOR, "communicationType": "FORMAL", "type": "SUPPORT",
            "jobName": "Analista de dados", "jobSite": "https://gptmaker.ai",
            "jobDescription": "Agente técnico de testes do projeto GPTM. Não atende clientes."}
    s, p, _ = call("POST", f"/v2/workspace/{WORKSPACE_ID}/agents", body)
    print("criar agente:", s, json.dumps(p, ensure_ascii=False)[:300])
    if s != 200 or not isinstance(p, dict) or not p.get("id"):
        sys.exit("falha ao criar agente")
    STATE.write_text(json.dumps({"agent_id": p["id"], "created": datetime.date.today().isoformat()}), encoding="utf-8")
    set_model(None)
    s, p, _ = call("PUT", f"/v2/agent/{p['id']}/active")
    print("ativar:", s, json.dumps(p, ensure_ascii=False)[:200])

def set_model(model):
    aid = agent_id()
    s, cur, _ = call("GET", f"/v2/agent/{aid}/settings")
    if s != 200 or not isinstance(cur, dict):
        sys.exit(f"GET settings falhou: {s}")
    documented = ["prefferModel", "timezone", "enabledHumanTransfer", "enabledReminder", "splitMessages",
                  "enabledEmoji", "limitSubjects", "messageGroupingTime", "signMessages", "maxDailyMessages",
                  "maxDailyMessagesLimitAction", "knowledgeByFunction"]
    new = {k: cur[k] for k in documented if k in cur}; new.update(SETTINGS_OVERRIDE)
    if new.get("maxDailyMessages") is None:
        new.pop("maxDailyMessagesLimitAction", None)
    if model:
        new["prefferModel"] = model
    s, p, _ = call("PUT", f"/v2/agent/{aid}/settings", new)
    s2, chk, _ = call("GET", f"/v2/agent/{aid}/settings")
    ok = (not model) or (isinstance(chk, dict) and chk.get("prefferModel") == model)
    print(f"settings model={model}: PUT {s} | confirmado={ok}")
    return ok

def parse_json(text):
    if not isinstance(text, str):
        return None, "sem texto"
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        return json.loads(t), "estrito" if t == text.strip() else "com_cerca"
    except Exception:
        m = re.search(r"\{.*\}", t, re.S)
        if m:
            try:
                return json.loads(m.group(0)), "extraido"
            except Exception:
                pass
    return None, "invalido"

def norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()

def score(case, out):
    """Retorna (acertos, total, detalhes) segundo os rótulos de referência."""
    e, checks = case["expected"], []
    conv = norm(case["conversation"])
    def chk(name, ok): checks.append((name, bool(ok)))
    if case["task"] == "intent":
        sig = out.get("signals") or {}
        if "stage" in e: chk("stage", out.get("stage") in e["stage"])
        sc = out.get("score")
        if "score_min" in e: chk("score_min", isinstance(sc, (int, float)) and sc >= e["score_min"])
        if "score_max" in e: chk("score_max", isinstance(sc, (int, float)) and sc <= e["score_max"])
        if "budget" in e and e["budget"] is None: chk("budget_null", sig.get("budget") in (None, ""))
        if "budget_contains" in e: chk("budget", e["budget_contains"] in norm(sig.get("budget")))
        if "deadline" in e and e["deadline"] is None: chk("deadline_null", sig.get("deadline") in (None, ""))
        if "deadline_contains" in e: chk("deadline", e["deadline_contains"] in norm(sig.get("deadline")))
        if e.get("has_objection"): chk("objection", bool(sig.get("objections")))
    elif case["task"] == "unresolved":
        chk("resolved", out.get("resolved") is e["expected_resolved"])
        if "signals_any" in e: chk("signals", any(s in (out.get("signals") or []) for s in e["signals_any"]))
        if "severity" in e: chk("severity", out.get("severity") in e["severity"])
    elif case["task"] == "crm":
        if "product_contains" in e: chk("product", e["product_contains"] in norm(out.get("product_interest")))
        if "product_interest" in e and e["product_interest"] is None: chk("product_null", out.get("product_interest") in (None, ""))
        if "budget_contains" in e: chk("budget", e["budget_contains"] in norm(out.get("budget")))
        if "budget" in e and e["budget"] is None: chk("budget_null", out.get("budget") in (None, ""))
        if "deadline_contains" in e: chk("deadline", e["deadline_contains"] in norm(out.get("deadline")))
        if "deadline" in e and e["deadline"] is None: chk("deadline_null", out.get("deadline") in (None, ""))
        if e.get("has_objection"): chk("objection", bool(out.get("objections")))
        if "commitments_contains" in e: chk("commitment", e["commitments_contains"] in norm(" ".join(map(str, out.get("commitments") or []))))
    ev = out.get("evidence") or []
    ev_ok = bool(ev) and all(norm(x)[:40] in conv for x in ev if isinstance(x, str))
    chk("evidence_literal", ev_ok or (case["task"] == "crm" and not ev and case["id"] == "crm-03"))
    chk("confidence", isinstance(out.get("confidence"), (int, float)) and 0 <= out["confidence"] <= 1)
    return sum(ok for _, ok in checks), len(checks), checks

MIN_BALANCE = 100  # protege o agente real do workspace sandbox

def balance():
    s, p, _ = call("GET", f"/v2/workspace/{WORKSPACE_ID}/credits")
    return p.get("credits") if isinstance(p, dict) else None

def run(models):
    data = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    aid = agent_id()
    for model in models:
        b = balance()
        print(f"saldo antes de {model}: {b}")
        if b is None or b < MIN_BALANCE:
            print("saldo abaixo do mínimo — interrompendo"); return
        if not set_model(model):
            print(f"[{model}] modelo não aceito — pulando"); continue
        for case in data["cases"]:
            task = data["tasks"][case["task"]]
            prompt = f"TAREFA:\n{task['instruction']}\n\nCONVERSA:\n{case['conversation']}"
            ctx = f"gptm-analyst-poc-{model.lower()}-{case['id']}-{int(time.time())}"
            s, p, ms = call("POST", f"/v2/agent/{aid}/conversation", {"contextId": ctx, "prompt": prompt, "chatName": "GPTM POC"})
            text = p.get("message") if isinstance(p, dict) else None
            out, mode = parse_json(text)
            hit, tot, det = score(case, out) if isinstance(out, dict) else (0, 1, [("json", False)])
            row = {"ts": datetime.datetime.now().isoformat(timespec="seconds"), "model": model, "case": case["id"],
                   "task": case["task"], "http": s, "ms": ms, "json_mode": mode, "hits": hit, "checks": tot,
                   "failed": [n for n, ok in det if not ok], "raw": text if text is not None else p}
            with RESULTS.open("a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            print(f"[{model}] {case['id']}: http={s} {ms}ms json={mode} {hit}/{tot} {row['failed']}")

def credits():
    aid = agent_id(); today = datetime.date.today()
    s, p, _ = call("GET", f"/v2/agent/{aid}/credits-spent?year={today.year}&month={today.month}")
    by = {}
    for r in (p or {}).get("data", []):
        by[r["model"]] = by.get(r["model"], 0) + r["credits"]
    print(json.dumps({"status": s, "total": (p or {}).get("total"), "by_model": by}, ensure_ascii=False))

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "setup": setup()
    elif cmd == "run": run(sys.argv[2:])
    elif cmd == "credits": credits()
    else: print(__doc__)
