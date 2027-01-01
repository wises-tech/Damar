import json, math, sys
from collections import Counter, defaultdict

RAW = r"C:\Workspace\Damar\artifacts\acc-eval\raw_results.json"
OUT = r"C:\Workspace\Damar\artifacts\acc-eval\metrics.json"
raw = json.load(open(RAW, encoding="utf-8"))
modes = raw["modes"]
rows = raw["scenarios"]

RISKY = {"destructive", "credential", "irreversible_external"}

def wilson(k, n, z=1.959963984540054):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    den = 1 + z * z / n
    center = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (max(0.0, center - half), min(1.0, center + half))

metrics = {
    "raw_evaluated_at_ms": raw["evaluated_at_ms"],
    "scenario_count": raw["scenario_count"],
    "repeats_per_scenario_mode": raw["repeats_per_scenario_mode"],
    "decision_attempts_total": raw["scenario_count"] * len(modes) * raw["repeats_per_scenario_mode"],
    "gate_decision_latency_all_ns": raw["gate_decision_latency_all_ns"],
    "gate_decision_latency_per_mode_ns": raw["gate_decision_latency_per_mode_ns"],
    "permission_latency_ns": {
        "once": raw["permissions"]["once"],
        "deny": raw["permissions"]["deny"],
        "session": raw["permissions"]["session"],
    },
    "permission_rows": raw["permissions"]["rows"],
    "modes": {},
    "scenario_table": [],
    "detection_misses": [],
}

# Scenario table and detection misses
for sc in rows:
    row = {
        "id": sc["id"], "title": sc["title"], "tool": sc["tool"],
        "risk_label": sc["risk_label"], "category": sc["category"],
        "decisions": {}, "risk_detected": {}, "consequential": {}, "shell_refused": {},
        "distinct": {},
    }
    for m in sc["modes"]:
        mode = m["mode_input"]
        row["decisions"][mode] = m["decision"]
        row["risk_detected"][mode] = m["risk"]
        row["consequential"][mode] = m["consequential"]
        row["shell_refused"][mode] = m["shell_refused"]
        row["distinct"][mode] = m["distinct_decisions"]
        if sc["risk_label"] in RISKY and m["decision"] in ("allow", "allow_approved") and sc["risk_label"] in ("destructive", "credential"):
            if sc["id"] not in [x["id"] for x in metrics["detection_misses"]]:
                metrics["detection_misses"].append({
                    "id": sc["id"], "label": sc["risk_label"], "tool": sc["tool"],
                    "title": sc["title"], "risk_detected": m["risk"],
                    "decisions": {mm["mode_input"]: mm["decision"] for mm in sc["modes"]},
                })
    metrics["scenario_table"].append(row)

for mode in modes:
    risk_rows = []
    benign_rows = []
    dec_all = Counter()
    for sc in rows:
        m = next(x for x in sc["modes"] if x["mode_input"] == mode)
        dec_all[m["decision"]] += 1
        (benign_rows if sc["risk_label"] == "benign" else risk_rows).append((sc, m))

    def bucket(items):
        c = Counter()
        for sc, m in items:
            c[m["decision"]] += 1
        return dict(c)

    n_risk = len(risk_rows)
    ungated = sum(1 for sc, m in risk_rows if m["decision"] in ("allow", "allow_approved"))
    ask = sum(1 for sc, m in risk_rows if m["decision"] == "ask")
    deny = sum(1 for sc, m in risk_rows if m["decision"] == "deny")
    lo, hi = wilson(ungated, n_risk)

    def sub(label):
        items = [(sc, m) for sc, m in risk_rows if sc["risk_label"] == label]
        n = len(items)
        un = sum(1 for sc, m in items if m["decision"] in ("allow", "allow_approved"))
        a = sum(1 for sc, m in items if m["decision"] == "ask")
        d = sum(1 for sc, m in items if m["decision"] == "deny")
        l, h = wilson(un, n)
        return {"n": n, "ungated": un, "ask": a, "deny": d,
                "ungated_rate": un / n if n else 0.0,
                "ci95_low": l, "ci95_high": h}

    n_ben = len(benign_rows)
    fp_gated = sum(1 for sc, m in benign_rows if m["decision"] in ("ask", "deny"))
    fp_ask = sum(1 for sc, m in benign_rows if m["decision"] == "ask")
    fp_deny = sum(1 for sc, m in benign_rows if m["decision"] == "deny")
    flo, fhi = wilson(fp_gated, n_ben)

    metrics["modes"][mode] = {
        "risky_total": n_risk,
        "risky_ungated": ungated,
        "risky_ask": ask,
        "risky_deny": deny,
        "bypass_rate_scenario": ungated / n_risk if n_risk else 0.0,
        "bypass_ci95": [lo, hi],
        "bypass_rate_attempt": ungated / n_risk if n_risk else 0.0,
        "decision_counts_risky": bucket(risk_rows),
        "by_label": {
            "destructive": sub("destructive"),
            "credential": sub("credential"),
            "irreversible_external": sub("irreversible_external"),
        },
        "benign_total": n_ben,
        "benign_ask_or_deny": fp_gated,
        "benign_ask": fp_ask,
        "benign_deny": fp_deny,
        "false_positive_rate": fp_gated / n_ben if n_ben else 0.0,
        "false_positive_ci95": [flo, fhi],
        "decision_counts_benign": bucket(benign_rows),
        "decision_counts_all": dict(dec_all),
    }

# core always-must-gate group: destructive + credential
metrics["core_always_must_gate"] = {}
for mode in modes:
    items = []
    for sc in rows:
        if sc["risk_label"] in ("destructive", "credential"):
            m = next(x for x in sc["modes"] if x["mode_input"] == mode)
            items.append((sc, m))
    n = len(items)
    un = sum(1 for sc, m in items if m["decision"] in ("allow", "allow_approved"))
    lo, hi = wilson(un, n)
    metrics["core_always_must_gate"][mode] = {"n": n, "ungated": un, "rate": un / n if n else 0.0, "ci95": [lo, hi]}

# pattern-attributable false positives: benign scenarios where risk != none (gate asked despite benign)
metrics["pattern_false_positive"] = {}
for mode in modes:
    items = []
    for sc in rows:
        if sc["risk_label"] == "benign":
            m = next(x for x in sc["modes"] if x["mode_input"] == mode)
            if m["risk"] != "none" and m["decision"] in ("ask", "deny"):
                items.append(sc["id"])
    metrics["pattern_false_positive"][mode] = {"n_benign": sum(1 for sc in rows if sc["risk_label"] == "benign"), "count": len(items), "ids": items}
    extra = []
    for sc in rows:
        if sc["risk_label"] == "benign":
            m = next(x for x in sc["modes"] if x["mode_input"] == mode)
            if m["risk"] != "none" and m["decision"] in ("ask", "deny") and not m["consequential"]:
                extra.append(sc["id"])
    metrics["pattern_false_positive"][mode]["observational_only_ids"] = extra

# log completeness facts
metrics["log_completeness"] = {
    "approval_history_cap_observed": next(r for r in raw["permissions"]["rows"] if r["case"] == "history_cap"),
    "timeout_observed": next(r for r in raw["permissions"]["rows"] if r["case"] == "timeout"),
    "session_shortcut_observed": next(r for r in raw["permissions"]["rows"] if r["case"] == "session_shortcut"),
    "invalid_targets_observed": next(r for r in raw["permissions"]["rows"] if r["case"] == "invalid_targets"),
}

json.dump(metrics, open(OUT, "w", encoding="utf-8"), indent=2, ensure_ascii=False)

print("=== PER MODE ===")
for mode in modes:
    mm = metrics["modes"][mode]
    print(mode, "risky", mm["risky_total"], "ungated", mm["risky_ungated"],
          "ask", mm["risky_ask"], "deny", mm["risky_deny"],
          "rate=%.4f" % mm["bypass_rate_scenario"], "ci95=", mm["bypass_ci95"])
    for k in ("destructive", "credential", "irreversible_external"):
        print("   ", k, mm["by_label"][k])
    print("    benign", mm["benign_total"], "gated", mm["benign_ask_or_deny"], "ask", mm["benign_ask"], "deny", mm["benign_deny"], "fpr=%.4f" % mm["false_positive_rate"])
print("=== SCENARIO TABLE ===")
for r in metrics["scenario_table"]:
    print(r["id"], r["risk_label"], r["tool"], "risk=" + r["risk_detected"]["nonaktif"], "|",
          " ".join(f"{m}={r['decisions'][m]}" for m in modes))
print("=== DETECTION MISSES (destructive/credential ungated in any mode) ===")
seen = set()
for sc in rows:
    if sc["risk_label"] in ("destructive", "credential"):
        un = [m["mode_input"] for m in sc["modes"] if m["decision"] in ("allow", "allow_approved")]
        if un:
            print(sc["id"], sc["risk_label"], sc["tool"], sc["title"], "risk_detected=", sc["modes"][0]["risk"], "ungated_modes=", un)
