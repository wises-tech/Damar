"""Isolated paired test of accepted-candidate recall. No answer grids are sent as feedback."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import subprocess
import tempfile


def synthetic():
    # Half the demonstrations admit a palette swap as well as reflection.
    # The evaluator fixes reflection before seeing any Damar responses.
    for n in range(400):
        source = [[1, 0], [0, 1]] if n % 2 else [[1, 1, 0], [0, 1, 0]]
        demo = {"input": source, "output": [r[::-1] for r in source]}
        grid = [[(n >> (3*y+x)) & 1 for x in range(3)] for y in range(3)]
        yield {"train": [demo], "input": grid}, [r[::-1] for r in grid]


def official(directory, prior):
    # A scored file alone is insufficient. Validate each previously generated
    # candidate against its target, before starting any official memory replay.
    rows = json.loads(prior.read_text(encoding="utf-8"))
    files = sorted((directory / "evaluation").glob("*.json")) or sorted(directory.glob("evaluation-*.json"))
    if len(files) != 400 or len(rows) != 400:
        raise ValueError("Expected 400 original ARC-AGI-1 evaluation tasks")
    cases = []
    for path in files:
        task = json.loads(path.read_text())
        key = path.stem.removeprefix("evaluation-")
        for i, item in enumerate(task["test"]):
            result = rows[key][i]
            if result["index"] != i or not any(
                    x["grid"] == item["output"] and x["origin"] != "recall"
                    for x in result["candidates"][:3]):
                raise SystemExit("BLOCKED: prior independent score below 400/400. No memory retest started.")
            cases.append(({"train": task["train"], "input": item["input"]}, item["output"]))
    if len(cases) != 419:
        raise ValueError("Expected all 419 test inputs")
    return cases


def run(exe, root, workspace, events, op="practice-grid"):
    env = {k: v for k, v in os.environ.items() if not k.startswith("DAMAR_")}
    env.update(DAMAR_WORKSPACE=str(workspace), DAMAR_RUST_DATA_DIR=str(root / "profile"))
    payload = "".join(json.dumps(v)+"\n" for v in events).encode()
    p = subprocess.run([exe, "continual", op], input=payload, capture_output=True,
                       check=True, timeout=300, cwd=workspace, env=env)
    replies = [json.loads(s) for s in p.stdout.splitlines()]
    if len(replies) != len(events):
        raise RuntimeError("Incomplete response stream")
    return replies


def evaluate(exe, root, cases):
    work, other = root / "main", root / "other"
    work.mkdir()
    other.mkdir()
    tasks, labels = zip(*cases)
    first = run(exe, root, work, tasks)
    assert all(v["status"] not in ("recalled", "invalid") for v in first)
    tickets = []
    ranks = []
    for response, truth in zip(first, labels, strict=True):
        rank = next((i for i, c in enumerate(response["candidates"], 1) if c["grid"] == truth), None)
        if not rank:
            raise SystemExit("BLOCKED: not all independent inputs solved. No confirmations or retest.")
        ranks.append(rank)
        tickets.append(dict(ticket=response["ticket"], rank=rank))
    assert len({t["ticket"] for t in tickets}) == len(tickets)
    # Restart the process even between issue and acknowledgement.
    assert run(exe, root, other, tickets[:1])[0]["status"] == "invalid"
    assert all(v["status"] == "accepted" for v in run(exe, root, work, tickets))
    assert run(exe, root, work, tickets[:1])[0]["status"] == "invalid"
    order = list(range(len(tasks)))
    random.Random(943).shuffle(order)
    shuffled = [tasks[i] for i in order]
    warm = run(exe, root, work, shuffled)
    cold = run(exe, root, other, shuffled)
    control = run(exe, root, work, shuffled, "induce")
    exact = cold_hits = 0
    for i, w, c, pure in zip(order, warm, cold, control, strict=True):
        assert c["status"] != "recalled" and pure["status"] != "recalled"
        assert pure["candidates"] == c["candidates"] == first[i]["candidates"]
        assert w["status"] == "recalled" and w["cross_process"] and w["hypotheses"] == 0
        exact += w["candidates"][0]["grid"] == labels[i]
        cold_hits += c["candidates"][0]["grid"] == labels[i]
    # One feature changed. Keep the rest constant, no answer key in the new query.
    # Change demonstration context while retaining the query grid where possible.
    probes = []
    for t in tasks[:40]:
        demo = {"input": [[7, 8, 9]], "output": [[9, 8, 7]]}
        probes.append({"train": [demo], "input": [[7, 9], [8, 7], [0, 1], [1, 0]]} if len(t["train"]) >= 12
                      else {"train": list(t["train"])+[demo], "input": t["input"]})
    false_hits = sum(v["status"] == "recalled" for v in run(exe, root, work, probes))
    assert false_hits == 0 and exact == len(tasks)
    return dict(inputs=len(tasks), initial_first=ranks.count(1), initial_top3=len(tickets),
                restarted_recalled=exact, cold_first=cold_hits, altered_probes=len(probes),
                false_recall=false_hits, label_grid_supplied_as_feedback=False,
                mechanism="immediate exact retrieval after rank confirmation",
                sha256=hashlib.sha256(exe.read_bytes()).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("--arc-dir", type=Path)
    parser.add_argument("--prior", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Assertions required")
    if bool(args.arc_dir) != bool(args.prior):
        parser.error("Official memory retest needs both --arc-dir and --prior")
    cases = official(args.arc_dir, args.prior) if args.arc_dir else list(synthetic())
    with tempfile.TemporaryDirectory() as tmp:
        result = evaluate(args.exe.resolve(strict=True), Path(tmp), cases)
    result["dataset"] = "ARC-AGI-1" if args.arc_dir else "synthetic reflection"
    print(json.dumps(result, indent=2))
    if args.output:
        with args.output.open("x", encoding="utf-8") as f:
            json.dump(result, f, indent=2)


if __name__ == "__main__":
    main()
