"""Recompute exact ARC scores from saved candidates. No solver process is launched."""
import argparse
import hashlib
import json
from pathlib import Path


def require(condition, context):
    if not condition:
        raise ValueError(f"Inconsistent benchmark evidence in {context}")


def audit(folder, paths):
    records = json.loads((folder / "semua-input.json").read_text(encoding="utf-8"))
    scores = json.loads((folder / "scores.json").read_text(encoding="utf-8"))
    digest = hashlib.sha256((folder / "damar.exe").read_bytes()).hexdigest()
    require(scores["sha256"] == digest and len(records) == 400, folder)
    solved = [set() for _ in range(3)]
    inputs = hits = 0
    for path in paths:
        key = path.stem.removeprefix("evaluation-")
        tests = json.loads(path.read_text(encoding="utf-8"))["test"]
        worst = 0
        for index, (row, test) in enumerate(zip(records[key], tests, strict=True)):
            inputs += 1
            choices = row["candidates"]
            require(row["index"] == index and 1 <= len(choices) <= 3, key)
            require(row["status"] not in ("invalid", "recalled"), key)
            require(row["assessment"]["test_verified"] is False, key)
            require(row["assessment"]["selected_program"] == choices[0]["program"], key)
            for candidate in choices:
                grid = candidate["grid"]
                require(1 <= len(grid) <= 30 and 1 <= len(grid[0]) <= 30, key)
                require(all(len(r) == len(grid[0]) and all(type(v) is int and 0 <= v <= 9
                            for v in r) for r in grid), key)
            rank = next((i for i, c in enumerate(choices, 1) if c["grid"] == test["output"]), None)
            require(rank == row["rank"], key)
            hits += rank is not None
            worst = max(worst, rank or 4)
        require(worst > 0, key)
        for limit, cohort in enumerate(solved, 1):
            if worst <= limit:
                cohort.add(key)
    expected = scores["composed"]
    require(inputs == 419 and hits == expected["inputs"], folder)
    require(len(solved[0]) == expected["strict1"] and len(solved[2]) == expected["strict3"], folder)
    return digest, hits, solved


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("runs", type=Path, nargs="+", help="First run is the reference")
    args = parser.parse_args()
    paths = sorted((args.data / "evaluation").glob("*.json")) or sorted(args.data.glob("evaluation-*.json"))
    require(len(paths) == 400, args.data)
    corpus = hashlib.sha256()
    for path in paths:
        corpus.update(hashlib.sha256(path.read_bytes()).digest())
    report = dict(corpus_sha256=corpus.hexdigest(), runs=[])
    for i, directory in enumerate(args.runs):
        digest, hits, solved = audit(directory, paths)
        if i == 0:
            baseline = solved
        strict = [dict(solved=len(s), gained=len(s - b), lost=len(b - s))
                  for s, b in zip(solved, baseline, strict=True)]
        report["runs"].append(dict(name=directory.name, sha256=digest, inputs_correct=hits,
                                   strict_by_attempt_limit=strict))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
