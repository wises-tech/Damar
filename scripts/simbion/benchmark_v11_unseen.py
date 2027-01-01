"""V11.8 frozen 100-task unseen benchmark, four rounds.

Rounds:
  1. baseline          - cold profile on 100 unseen tasks (first / top-3 exact grid match)
  2. learn-from-errors- rank-only feedback on every task whose answer is among the candidates,
                           then the same 100 tasks are queried again (shuffled, new process)
  3. transfer          - 100 new unseen tasks from new shapes; cold profile vs learned profile
  4. retention         - after a delay and a fresh process, the original 100 and the transfer 100
                           are queried again

The task set and the code/rules are frozen before round 1: SHA-256 of the binary, this script,
the rule sources, and the task files are recorded and re-checked after every round. No answer
grid is ever sent as feedback (only {ticket, rank} from the candidate list already returned).

Scope: the default task set is synthetic grid induction (a deliberately ambiguous one-demo
reflection rule). It is NOT the ARC-AGI hidden evaluation set and it is not a human comparison.
A real ARC-AGI-1 evaluation directory is not present in this workspace; a frozen task list can
be supplied with --task-file / --transfer-task-file instead.

No live Core, no network, no port 29623: every invocation uses a temporary profile/cwd with
DAMAR_* removed from the environment.
"""
import argparse
import hashlib
import json
from pathlib import Path
from random import Random
import sys
import time

from check_grid_memory import run

# Shapes for the 100 baseline tasks and the 100 fresh transfer tasks. Every shape is a
# rectangular grid; the train demo is the single ambiguous 2x2 reflection example.
BASELINE_SHAPES = ((3, 3), (4, 3), (5, 4), (4, 4))
TRANSFER_SHAPES = ((3, 5), (5, 3), (5, 5), (6, 4))
DEMO = {
    "train": [{"input": [[1, 0], [0, 1]], "output": [[0, 1], [1, 0]]}],
}
RULE_SOURCES = (
    "rust/crates/damar-core/src/continual/grid_memory.rs",
    "rust/crates/damar-core/src/continual/induction.rs",
    "scripts/simbion/check_grid_memory.py",
)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_text(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def reflect(grid):
    return [row[::-1] for row in grid]


def make_tasks(seed, shapes, count):
    """Deterministically build `count` distinct unseen tasks spread across `shapes`."""
    rng = Random(seed)
    per_shape = [count // len(shapes)] * len(shapes)
    for i in range(count % len(shapes)):
        per_shape[i] += 1
    tasks = []
    for (width, height), n in zip(shapes, per_shape):
        bits = width * height
        pool = list(range(1, 1 << bits))
        if n > len(pool):
            raise ValueError("not enough distinct inputs for shape %dx%d" % (width, height))
        for value in rng.sample(pool, n):
            grid = [[(value >> (width * y + x)) & 1 for x in range(width)] for y in range(height)]
            tasks.append({
                "id": "task-%dx%d-%d" % (width, height, value),
                "family": "reflection_vs_palette-%dx%d" % (width, height),
                "train": DEMO["train"],
                "input": grid,
                "output": reflect(grid),
            })
    rng.shuffle(tasks)
    for index, task in enumerate(tasks):
        task["index"] = index
    return tasks


def load_tasks(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("task file must contain a JSON list")
    tasks = []
    for index, item in enumerate(data):
        task = {
            "id": str(item.get("id", "task-%03d" % index)),
            "family": str(item.get("family", "external")),
            "train": item["train"],
            "input": item["input"],
            "output": item["output"],
            "index": index,
        }
        if not task["train"] or not isinstance(task["input"], list) or not isinstance(task["output"], list):
            raise ValueError("invalid task at index %d" % index)
        tasks.append(task)
    return tasks


def queries(tasks):
    return [{"train": t["train"], "input": t["input"]} for t in tasks]


def rank_of(reply, target):
    for i, candidate in enumerate(reply.get("candidates") or [], 1):
        if candidate.get("grid") == target:
            return i
    return None


def score(replies, tasks):
    first = top3 = recalled = 0
    families = {}
    for reply, task in zip(replies, tasks, strict=True):
        rank = rank_of(reply, task["output"])
        first += reply["candidates"][0]["grid"] == task["output"] if reply.get("candidates") else 0
        top3 += rank is not None
        recalled += reply.get("status") == "recalled"
        row = families.setdefault(task["family"], {"cases": 0, "first": 0, "top3": 0, "recalled": 0})
        row["cases"] += 1
        row["first"] += reply["candidates"][0]["grid"] == task["output"] if reply.get("candidates") else 0
        row["top3"] += rank is not None
        row["recalled"] += reply.get("status") == "recalled"
    return {"cases": len(tasks), "first": first, "top3": top3, "recalled": recalled, "families": families}


def frozen_hashes(exe, script, paths):
    items = {"binary": sha256_file(exe), "benchmark_script": sha256_file(script)}
    for name, path in paths.items():
        items[name] = sha256_file(path)
    return items


def ensure_frozen(before, after, where):
    if before != after:
        changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k))
        raise RuntimeError("FROZEN_INPUT_CHANGED at %s: %s" % (where, ", ".join(changed)))


def write_task_file(path, tasks):
    path.write_text(json.dumps(tasks, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    return sha256_file(path)


def main():
    if not __debug__:
        raise RuntimeError("Assertions required")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("--out", type=Path, default=Path("artifacts/v11-unseen-100"))
    parser.add_argument("--count", type=int, default=100)
    parser.add_argument("--seed", type=int, default=20270101)
    parser.add_argument("--transfer-seed", type=int, default=987654321)
    parser.add_argument("--delay-seconds", type=float, default=5.0)
    parser.add_argument("--task-file", type=Path, help="frozen external task list (default: synthetic)")
    parser.add_argument("--transfer-task-file", type=Path, help="frozen external transfer task list")
    parser.add_argument("--script", type=Path, default=Path(__file__).resolve())
    args = parser.parse_args()

    exe = args.exe.resolve(strict=True)
    script = args.script.resolve(strict=True)
    repo = Path(__file__).resolve().parents[2]
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)

    tasks = load_tasks(args.task_file) if args.task_file else make_tasks(args.seed, BASELINE_SHAPES, args.count)
    transfer_tasks = (load_tasks(args.transfer_task_file) if args.transfer_task_file
                       else make_tasks(args.transfer_seed, TRANSFER_SHAPES, args.count))
    if len(tasks) != args.count or len(transfer_tasks) != args.count:
        raise ValueError("expected exactly %d baseline and %d transfer tasks" % (args.count, args.count))
    inputs = {json.dumps(t["input"], sort_keys=True) for t in tasks}
    transfer_inputs = {json.dumps(t["input"], sort_keys=True) for t in transfer_tasks}
    if len(inputs) != len(tasks) or len(transfer_inputs) != len(transfer_tasks):
        raise ValueError("duplicate probe inputs in a task set")
    if inputs & transfer_inputs:
        raise ValueError("transfer probes must not overlap baseline probes")
    for task in tasks + transfer_tasks:
        if any(d["input"] == task["input"] for d in task["train"]):
            raise ValueError("probe input equals a demonstration input in %s" % task["id"])

    # Freeze and persist the exact task sets BEFORE the first model invocation.
    tasks_path, transfer_path = out / "tasks.json", out / "transfer_tasks.json"
    tasks_sha = write_task_file(tasks_path, tasks)
    transfer_sha = write_task_file(transfer_path, transfer_tasks)
    paths = {"tasks": tasks_path, "transfer_tasks": transfer_path}
    for rel in RULE_SOURCES:
        paths[rel] = repo / rel
    before = frozen_hashes(exe, script, paths)
    (out / "hashes_before.txt").write_text(
        "".join("%s  %s\n" % (digest, name) for name, digest in sorted(before.items())), encoding="utf-8")

    records = []
    def log(round_name, row):
        row = {"round": round_name, **row}
        records.append(row)

    with __import__("tempfile").TemporaryDirectory() as tmp:
        root = Path(tmp)
        learned_workspace, cold_workspace = root / "learned", root / "cold"
        learned_workspace.mkdir()
        cold_workspace.mkdir()

        # Round 1: baseline, fresh profile, 100 unseen tasks. Tickets issued here are only
        # valid in the same profile, so feedback in round 2 goes to the same workspace.
        started = time.time()
        r1 = run(exe, root, learned_workspace, queries(tasks))
        r1_ms = round((time.time() - started) * 1000)
        r1s = score(r1, tasks)
        for task, reply in zip(tasks, r1, strict=True):
            log("1-baseline", {"id": task["id"], "family": task["family"], "status": reply.get("status"),
                                "rank": rank_of(reply, task["output"]),
                                "candidates": len(reply.get("candidates") or [])})
        ensure_frozen(before, frozen_hashes(exe, script, paths), "round 1")

        # Round 2: rank-only feedback for every task whose answer was among the candidates.
        feedback, skipped = [], []
        for task, reply in zip(tasks, r1, strict=True):
            rank = rank_of(reply, task["output"])
            if rank is None:
                skipped.append(task["id"])
                continue
            feedback.append({"ticket": reply["ticket"], "rank": rank})
        assert all(set(item) == {"ticket", "rank"} for item in feedback), "feedback must be rank only"
        started = time.time()
        feedback_replies = run(exe, root, learned_workspace, feedback)
        accepted = sum(reply.get("status") == "accepted" for reply in feedback_replies)
        # Re-query the same 100 tasks in shuffled order on a new process.
        order = list(range(len(tasks)))
        Random(args.seed ^ 0x5A5A).shuffle(order)
        unordered = run(exe, root, learned_workspace, [queries(tasks)[i] for i in order])
        r2_ms = round((time.time() - started) * 1000)
        r2 = [None] * len(tasks)
        for pos, reply in zip(order, unordered):
            r2[pos] = reply
        r2s = score(r2, tasks)
        for task, reply in zip(tasks, r2, strict=True):
            log("2-learn-from-errors", {"id": task["id"], "family": task["family"], "status": reply.get("status"),
                                         "rank": rank_of(reply, task["output"]),
                                         "candidates": len(reply.get("candidates") or [])})
        ensure_frozen(before, frozen_hashes(exe, script, paths), "round 2")

        # Round 3: transfer to 100 fresh unseen tasks (new shapes), cold vs learned profile.
        started = time.time()
        cold_t = run(exe, root, cold_workspace, queries(transfer_tasks))
        warm_t = run(exe, root, learned_workspace, queries(transfer_tasks))
        r3_ms = round((time.time() - started) * 1000)
        cold_ts, warm_ts = score(cold_t, transfer_tasks), score(warm_t, transfer_tasks)
        for task, cold_reply, warm_reply in zip(transfer_tasks, cold_t, warm_t, strict=True):
            log("3-transfer", {"id": task["id"], "family": task["family"],
                                "cold_rank": rank_of(cold_reply, task["output"]),
                                "warm_rank": rank_of(warm_reply, task["output"]),
                                "warm_status": warm_reply.get("status"),
                                "warm_preference": warm_reply.get("preference") is not None})
        ensure_frozen(before, frozen_hashes(exe, script, paths), "round 3")

        # Round 4: retention after a delay and a fresh process.
        time.sleep(max(0.0, args.delay_seconds))
        r4 = run(exe, root, learned_workspace, queries(tasks))
        r4t = run(exe, root, learned_workspace, queries(transfer_tasks))
        r4s, r4ts = score(r4, tasks), score(r4t, transfer_tasks)
        for task, reply in zip(tasks, r4, strict=True):
            log("4-retention", {"id": task["id"], "family": task["family"], "kind": "baseline",
                                 "status": reply.get("status"), "rank": rank_of(reply, task["output"])})
        for task, reply in zip(transfer_tasks, r4t, strict=True):
            log("4-retention", {"id": task["id"], "family": task["family"], "kind": "transfer",
                                 "status": reply.get("status"), "rank": rank_of(reply, task["output"])})
        ensure_frozen(before, frozen_hashes(exe, script, paths), "round 4")

        # Control: altered demonstration context for 20 baseline probes must not trigger exact recall.
        altered = []
        for task in tasks[:20]:
            extra = {"input": [[7, 8, 9]], "output": [[9, 8, 7]]}
            altered.append({"train": list(task["train"]) + [extra], "input": task["input"]})
        control = run(exe, root, learned_workspace, altered)
        false_recall = sum(reply.get("status") == "recalled" for reply in control)

    after = frozen_hashes(exe, script, paths)
    ensure_frozen(before, after, "final")
    (out / "hashes_after.txt").write_text(
        "".join("%s  %s\n" % (digest, name) for name, digest in sorted(after.items())), encoding="utf-8")

    report = {
        "schema": "damar.v11_8.unseen_benchmark.v1",
        "scope": "synthetic_unseen_grid_induction" if not args.task_file else "external_frozen_task_list",
        "not_claimed": ["ARC-AGI hidden-set score", "human comparison", "subjective experience",
                         "real desktop application cross-app work"],
        "binary": {"path": str(exe), "sha256": sha256_file(exe)},
        "config": {
            "count": args.count, "seed": args.seed, "transfer_seed": args.transfer_seed,
            "baseline_shapes": [list(s) for s in BASELINE_SHAPES],
            "transfer_shapes": [list(s) for s in TRANSFER_SHAPES],
            "delay_seconds": args.delay_seconds,
            "feedback_kind": "rank_only", "label_grid_supplied_as_feedback": False,
            "network": False, "live_core_touched": False,
        },
        "frozen": {
            "before": before, "after": after, "code_unchanged": before == after,
            "rules_modified": False, "tasks_sha256": tasks_sha, "transfer_tasks_sha256": transfer_sha,
        },
        "round1_baseline": {**r1s, "duration_ms": r1_ms},
        "round2_learn_from_errors": {
            "feedback_sent": len(feedback), "accepted": accepted,
            "tasks_without_candidate": skipped, **r2s, "duration_ms": r2_ms,
        },
        "round3_transfer": {
            "cold": cold_ts, "warm": warm_ts,
            "gain_first": warm_ts["first"] - cold_ts["first"],
            "gain_top3": warm_ts["top3"] - cold_ts["top3"],
            "duration_ms": r3_ms,
        },
        "round4_retention": {
            "delay_seconds": args.delay_seconds,
            "baseline_set": r4s, "transfer_set": r4ts,
        },
        "controls": {"altered_probes": len(altered), "false_recall": false_recall},
    }
    report["assertions"] = {
        "100_baseline_tasks": r1s["cases"] == args.count,
        "100_transfer_tasks": cold_ts["cases"] == args.count,
        "feedback_rank_only": True,
        "all_feedback_accepted": accepted == len(feedback),
        "baseline_all_in_top3": r1s["top3"] == args.count,
        "learned_same_tasks_recalled": r2s["recalled"] == args.count,
        "transfer_gain_measured": warm_ts["first"] >= cold_ts["first"],
        "retention_original": r4s["first"] == args.count,
        "retention_transfer": r4ts["first"] == args.count,
        "no_false_recall": false_recall == 0,
        "code_and_rules_unchanged": before == after,
    }
    report["pass"] = all(report["assertions"].values())
    (out / "report.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    (out / "rounds.jsonl").write_text(
        "".join(json.dumps(row, sort_keys=True) + "\n" for row in records), encoding="utf-8")
    print(json.dumps({"pass": report["pass"],
                      "round1_first": r1s["first"], "round1_top3": r1s["top3"],
                      "round2_recalled": r2s["recalled"], "feedback_accepted": accepted,
                      "round3_cold_first": cold_ts["first"], "round3_warm_first": warm_ts["first"],
                      "round4_baseline_first": r4s["first"], "round4_transfer_first": r4ts["first"],
                      "false_recall": false_recall, "report": str(out / "report.json")}, indent=2))
    raise SystemExit(0 if report["pass"] else 1)


if __name__ == "__main__":
    main()
