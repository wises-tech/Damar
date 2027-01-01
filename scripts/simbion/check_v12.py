"""Synthetic CLI regression. No participant, ARC or native-desktop score."""
from pathlib import Path
import hashlib
import json
import sys
import tempfile

from check_grid_memory import run, evaluate, synthetic
from check_release import invoke


def grid(n, width):
    return dict(train=[dict(input=[[1, 0], [0, 1]], output=[[0, 1], [1, 0]])],
                input=[[(n >> (width*y+x)) & 1 for x in range(width)] for y in range(4)])


def transfer(exe, root):
    work = root / "transfer"
    work.mkdir()
    probes = [grid(i, 5) for i in range(160, 180)]

    def score(tasks):
        results = run(exe, root, work, tasks)
        if any(v["status"] in ("recalled", "invalid") for v in results):
            raise ValueError("Expected unseen probes")
        return sum(v["candidates"][0]["grid"] == [r[::-1] for r in t["input"]]
                   for t, v in zip(tasks, results, strict=True))

    cold = score(probes)
    examples = [grid(i, 3) for i in range(1, 13)]
    tickets = []
    for task, result in zip(examples, run(exe, root, work, examples), strict=True):
        target = [r[::-1] for r in task["input"]]
        rank = next(i for i, c in enumerate(result["candidates"], 1) if c["grid"] == target)
        tickets.append(dict(ticket=result["ticket"], rank=rank))
    if not all(v["status"] == "accepted" for v in run(exe, root, work, tickets)):
        raise ValueError("Rejected feedback")
    return dict(before=cold, after=score(probes), new=score([grid(i, 5) for i in range(200, 220)]))


def measure(exe, root):
    work = root / "inventory"
    work.mkdir()

    def observe():
        files = invoke(exe, work, root / "data", "mind", "periksa berkas")["body"]["files"]
        if files["truncated"] or not files["observed"]:
            raise ValueError("Incomplete observation")
        return {node["id"]: node["stamp"] for node in files["nodes"]}

    previous = observe()
    inventory = perspective = 0
    for i in range(20):
        (work / f"case{i}.txt").write_text(str(i))
        now = observe()
        inventory += len(now) == i + 1 and previous.items() <= now.items()
        previous = now
        leave = "pergi ana; " if i % 2 else ""
        who = "ana budi" if i % 4 >= 2 else "ana"
        request = (f"simulasi kognitif perspektif hadir ana; hadir budi; lokasi obj{i} kotak; "
                   f"{leave}lokasi obj{i} rak; hadir ana; tanya {who} obj{i}")
        outcome = invoke(exe, work, root / "data", "mind", request)["mind"]["perspective_task"]
        perspective += (outcome["belief"] == ("kotak" if leave else "rak")
                        and outcome["actual"] == "rak" and outcome["dispatch"] is False)
    return dict(inventory=inventory, perspective=perspective)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    exe = Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        cases = list(synthetic())
        learning = evaluate(exe, root, cases[101:141:2])
        results = measure(exe, root)
        results.update(learning=learning, transfer=transfer(exe, root))
        reasoning_dir = root / "independent"
        reasoning_dir.mkdir()
        reasoning = evaluate(exe, reasoning_dir, cases[142:182:2])
        results["reasoning_first"] = reasoning["initial_first"]
        print(json.dumps(dict(scope="synthetic_5x20", sha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
                              **results), indent=2))
        raise SystemExit(int(min(results["inventory"], results["perspective"], results["reasoning_first"],
                                 learning["restarted_recalled"], results["transfer"]["new"]) != 20))
