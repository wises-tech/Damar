"""Test introspective ranking reports against a separate intervention process."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile


def run(exe, batch, mode):
    with tempfile.TemporaryDirectory() as tmp:
        env = {k: v for k, v in os.environ.items() if not k.startswith("DAMAR_")}
        env.update(DAMAR_WORKSPACE=tmp, DAMAR_RUST_DATA_DIR=tmp)
        proc = subprocess.run([exe, "continual", "induce", mode], input=batch,
                              capture_output=True, env=env, cwd=tmp, check=True, timeout=600)
        return list(map(json.loads, proc.stdout.splitlines()))


def audit(exe, data):
    records = []
    paths = sorted((data / "evaluation").glob("*.json")) or sorted(data.glob("evaluation-*.json"))
    for file in paths:
        doc = json.loads(file.read_text())
        for sample in doc["test"]:
            train = [dict(input=x["input"], output=x["output"]) for x in doc["train"]]
            records.append((file.stem, dict(input=sample["input"], train=train), sample["output"]))
    if len(paths) != 400 or len(records) != 419:
        raise ValueError("Expected 400 evaluation tasks and 419 test inputs")
    batch = "".join(json.dumps(x)+"\n" for _,x,_ in records).encode()
    original = run(exe, batch, "composed")
    neutral = run(exe, batch, "without-validation-priority")
    reports = changes = 0
    tasks = {}
    evidence = {}
    for (key, _, truth), a, b in zip(records, original, neutral, strict=True):
        assert a["status"] not in ("invalid", "recalled") and a["status"] == b["status"]
        assert a["hypotheses"] == b["hypotheses"] and a["alternatives"] == b["alternatives"]
        x, y = a["candidates"][0], b["candidates"][0]
        changed = x["grid"] != y["grid"]
        trace = a["validation_intervention"]
        if trace is not None:
            reports += 1
            assert trace["active"] and not b["validation_intervention"]["active"]
            assert trace["without_precedence"] == y["program"]
            assert trace["selected"] == x["program"]
            assert trace["changed"] == changed
        else:
            assert not changed
        changes += changed
        kind = "cross_validated" if x.get("structural_support") else a["status"]
        counts = evidence.setdefault(kind, dict(correct=0, inputs=0))
        counts["inputs"] += 1
        counts["correct"] += x["grid"] == truth
        def rank(d):
            return next((i for i,c in enumerate(d["candidates"], 1) if c["grid"] == truth),4)
        tasks.setdefault(key, []).append([rank(a), rank(b)])
    comparisons = {}
    for k in [1,2,3]:
        active, control = [{key for key, rows in tasks.items() if all(r[j]<=k for r in rows)}
                           for j in [0,1]]
        comparisons[k] = dict(active=len(active), control=len(control),
                              gains=len(active-control), losses=len(control-active))
    return dict(sha256=hashlib.sha256(exe.read_bytes()).hexdigest(), reports=reports,
                changed_inputs=changes, evidence=evidence, all_inputs_required=comparisons,
                scope="grid_ranking_only")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    parser = argparse.ArgumentParser()
    parser.add_argument("exe", type=Path)
    parser.add_argument("data", type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(args.exe.resolve(strict=True), args.data), indent=2))
