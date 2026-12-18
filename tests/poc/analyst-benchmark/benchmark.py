"""PoC: GPT Maker como provedor de IA (agente analista) — benchmark de modelos.

Uso (a partir da raiz do repositório):
    python -I tests/poc/analyst-benchmark/benchmark.py setup
    python -I tests/poc/analyst-benchmark/benchmark.py adopt AGENT_ID   # reaproveita um agente existente
    python -I tests/poc/analyst-benchmark/benchmark.py run MODEL [MODEL ...]
    python -I tests/poc/analyst-benchmark/benchmark.py credits

Efeitos externos (autorizados pelo usuário em 2026-12-17, Grill R5-Q2):
  - setup: cria UM agente de teste no workspace sandbox e ajusta suas configurações.
  - run:   altera o modelo (prefferModel) desse agente e chama /conversation com conversas fictícias
           (cada chamada cria um chat do tipo API com contextId prefixado "gptm-analyst-poc-").
Nunca toca em outros agentes. O token é lido do .env e nunca é impresso.
"""
import json, re, sys, time, uuid, pathlib, datetime, urllib.request, urllib.error

ROOT = pathlib.Path(__file__).resolve().parents[3]
HERE = pathlib.Path(__file__).resolve().parent
STATE = HERE / "state.json"          # id do agente de teste (sem segredos)
SET = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--set=")), "")
RESULTS = HERE / (f"results-{SET}.jsonl" if SET else "results.jsonl")   # uma linha por chamada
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

PROFILE = {"name": AGENT_NAME, "behavior": BEHAVIOR, "communicationType": "FORMAL", "type": "SUPPORT",
           "jobName": "Analista de dados", "jobSite": "https://gptmaker.ai",
           "jobDescription": "Agente técnico de testes do projeto GPTM. Não atende clientes."}

def adopt(aid):
    """Converte um agente existente (autorizado pelo usuário) em analista de teste.
    Remove os treinamentos para não contaminar as análises (faça backup antes)."""
    STATE.write_text(json.dumps({"agent_id": aid, "adopted": datetime.date.today().isoformat()}), encoding="utf-8")
    s, p, _ = call("PUT", f"/v2/agent/{aid}", PROFILE)
    print("perfil:", s, json.dumps(p, ensure_ascii=False)[:160])
    s, tr, _ = call("GET", f"/v2/agent/{aid}/trainings")
    for t_ in (tr or {}).get("data", []):
        s2, p2, _ = call("DELETE", f"/v2/training/{t_['id']}")
        print("remover treinamento:", s2, p2)
    set_model(None)
    s, chk, _ = call("GET", f"/v2/agent/{aid}")
    s2, tr2, _ = call("GET", f"/v2/agent/{aid}/trainings")
    print("verificação: nome =", chk.get("name"), "| status =", chk.get("status"),
          "| behavior igual =", chk.get("behavior") == BEHAVIOR, "| treinamentos =", (tr2 or {}).get("count"))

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

# créditos por resposta, documentados em https://developer.gptmaker.ai/billing.md
COST = {"CLAUDE_5_5_HAIKU": 1, "CLAUDE_5_5_SONNET": 5, "CLAUDE_5_5_OPUS": 14, "GPT_6_LUNA": 1, "GPT_5_6_LUNA": 1,
        "GPT_5_MINI": 1, "GPT_4_1_MINI": 1, "GPT_5_4_MINI": 2, "GPT_6_1_SOL": 5, "GPT_5_6_TERRA": 7,
        "DEEPSEEK_V4_FLASH": 1, "DEEPSEEK_CHAT": 1, "DEEPSEEK_V4_PRO": 5, "DEEPINFRA_LLAMA3_3": 1,
        "QWEN_2_5_MAX": 3, "SABIA_3_1": 3}
SETTLE_SECONDS = 15   # erro transitório "rollback-only" logo após trocar o modelo (observado em 2026-12-17)

def balance():
    s, p, _ = call("GET", f"/v2/workspace/{WORKSPACE_ID}/credits")
    return p.get("credits") if isinstance(p, dict) else None

def last_rows():
    rows = {}
    if RESULTS.exists():
        for l in RESULTS.read_text(encoding="utf-8").splitlines():
            if l.strip():
                r = json.loads(l); rows[(r["model"], r["case"])] = r
    return rows

def failed(r):
    return r["json_mode"] == "sem texto" or r.get("raw") == ""

def load_cases():
    data = json.loads((HERE / (f"cases-{SET}.json" if SET else "cases.json")).read_text(encoding="utf-8"))
    if "tasks_from" in data:
        data["tasks"] = json.loads((HERE / data["tasks_from"]).read_text(encoding="utf-8"))["tasks"]
    return data

def run(models, retry_failed=False):
    data = load_cases()
    aid = agent_id()
    prev = last_rows()
    for model in models:
        cases = data["cases"]
        if retry_failed:
            cases = [c for c in cases if (model, c["id"]) in prev and failed(prev[(model, c["id"])])]
            if not cases:
                continue
        b = balance()
        print(f"saldo antes de {model}: {b}")
        need = COST.get(model, 14) * len(cases) + 10
        if b is None or b < need:
            print(f"saldo insuficiente para {model} (precisa ~{need}) — interrompendo"); return
        if not set_model(model):
            print(f"[{model}] modelo não aceito — pulando"); continue
        time.sleep(SETTLE_SECONDS)
        for case in cases:
            task = data["tasks"][case["task"]]
            prompt = f"TAREFA:\n{task['instruction']}\n\nCONVERSA:\n{case['conversation']}"
            # contextId com mais de 52 caracteres falha ("rollback-only", HTTP 200) — confirmado em 2026-12-17
            ctx = f"gptm-analyst-{uuid.uuid4().hex[:20]}"
            for attempt in range(1, 4):
                s, p, ms = call("POST", f"/v2/agent/{aid}/conversation", {"contextId": f"{ctx}{attempt}", "prompt": prompt, "chatName": "GPTM POC"})
                if s == 200 and isinstance(p, dict) and p.get("success") is not False and p.get("message"):
                    break
                time.sleep(5 * attempt)
            text = p.get("message") if isinstance(p, dict) else None
            out, mode = parse_json(text)
            hit, tot, det = score(case, out) if isinstance(out, dict) else (0, 1, [("json", False)])
            row = {"ts": datetime.datetime.now().isoformat(timespec="seconds"), "model": model, "case": case["id"],
                   "task": case["task"], "http": s, "ms": ms, "attempts": attempt, "context_id": f"{ctx}{attempt}", "json_mode": mode, "hits": hit, "checks": tot,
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
    elif cmd == "adopt": adopt(sys.argv[2])
    elif cmd == "run": run([m for m in sys.argv[2:] if not m.startswith("--")], "--retry-failed" in sys.argv)
    elif cmd == "credits": credits()
    else: print(__doc__)
