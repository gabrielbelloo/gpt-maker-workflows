"""Resume results.jsonl do benchmark do analista em uma tabela Markdown.

Uso: python -I tests/poc/analyst-benchmark/analyze.py [--credits]
  --credits  consulta (GET) o consumo real por modelo no dia de hoje.
"""
import json, sys, statistics, pathlib, datetime, collections

HERE = pathlib.Path(__file__).resolve().parent
_SET = next((x.split("=", 1)[1] for x in sys.argv if x.startswith("--set=")), "")
_all = [json.loads(l) for l in (HERE / (f"results-{_SET}.jsonl" if _SET else "results.jsonl")).read_text(encoding="utf-8").splitlines() if l.strip()]
_last = {}
for _r in _all:
    _last[(_r["model"], _r["case"])] = _r   # vale a última execução de cada (modelo, caso)
rows = list(_last.values())

real = {}
if "--credits" in sys.argv:
    sys.path.insert(0, str(HERE))
    import benchmark as b
    t = datetime.date.today()
    s, p, _ = b.call("GET", f"/v2/agent/{b.agent_id()}/credits-spent?year={t.year}&month={t.month}&day={t.day}")
    for r in (p or {}).get("data", []):
        if r.get("day") == t.day:
            real[r["model"]] = real.get(r["model"], 0) + r["credits"]

by = collections.defaultdict(list)
for r in rows:
    by[r["model"]].append(r)

def pct(a, b):
    return 100.0 * a / b if b else 0.0

out = []
for model, rs in by.items():
    n = len(rs)
    ok_json = sum(r["json_mode"] in ("estrito", "com_cerca", "extraido") for r in rs)
    strict = sum(r["json_mode"] == "estrito" for r in rs)
    hits, checks = sum(r["hits"] for r in rs), sum(r["checks"] for r in rs)
    task = {}
    for tk in ("intent", "unresolved", "crm"):
        tr = [r for r in rs if r["task"] == tk]
        task[tk] = pct(sum(r["hits"] for r in tr), sum(r["checks"] for r in tr))
    ev_fail = sum("evidence_literal" in r["failed"] for r in rs)
    lat = sorted(r["ms"] for r in rs if r["json_mode"] != "sem texto")
    retries = sum(r.get("attempts", 1) - 1 for r in rs)
    failed_calls = sum(r["json_mode"] == "sem texto" for r in rs)
    calls_made = sum(r.get("attempts", 1) for r in rs)
    try:
        sys.path.insert(0, str(HERE)); import benchmark as b2; doc_cost = b2.COST.get(model)
    except Exception:
        doc_cost = None
    out.append({
        "model": model, "n": n, "acc": pct(hits, checks), "intent": task["intent"], "unresolved": task["unresolved"],
        "crm": task["crm"], "json": pct(ok_json, n), "strict": pct(strict, n), "ev_ok": pct(n - ev_fail, n),
        "lat_med": statistics.median(lat) / 1000 if lat else None, "lat_max": lat[-1] / 1000 if lat else None,
        "retries": retries, "failed": failed_calls, "doc_cost": doc_cost,
        "real_cost_per_call": (real.get(model) / calls_made) if real.get(model) is not None and calls_made else None,
    })

out.sort(key=lambda x: (-x["acc"], x["doc_cost"] or 99, x["lat_med"] or 99))
print("| Modelo | Acerto geral | Intenção (1) | Não resolvido (4) | CRM (16) | JSON válido | JSON estrito | Evidência literal | Latência mediana | Latência máx. | Falhas / novas tentativas | Créditos/resposta (doc) | Créditos/chamada (medido) |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
f = lambda v, s="%": "—" if v is None else (f"{v:.0f}{s}" if s == "%" else f"{v:.1f}{s}")
for o in out:
    print(f"| {o['model']} | {f(o['acc'])} | {f(o['intent'])} | {f(o['unresolved'])} | {f(o['crm'])} | {f(o['json'])} | {f(o['strict'])} | "
          f"{f(o['ev_ok'])} | {f(o['lat_med'], ' s')} | {f(o['lat_max'], ' s')} | {o['failed']} / {o['retries']} | "
          f"{o['doc_cost'] if o['doc_cost'] is not None else '—'} | {f(o['real_cost_per_call'], '') if o['real_cost_per_call'] is not None else '—'} |")

print("\nFalhas por verificação (todas as chamadas):")
fails = collections.Counter(x for r in rows for x in r["failed"])
for k, v in fails.most_common():
    print(f"- {k}: {v}")
