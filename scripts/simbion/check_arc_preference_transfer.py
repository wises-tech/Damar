"""Test rank feedback across disjoint ARC tasks in two isolated profiles."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import random
import tempfile

from check_grid_memory import official, run


def rank(doc, truth):
    if doc["status"] in ("recalled", "invalid"):
        raise ValueError("Expected independent reasoning")
    return next(i for i, candidate in enumerate(doc["candidates"], 1)
                if candidate["grid"] == truth)


def grids(doc):
    return Counter(json.dumps(v["grid"]) for v in doc["candidates"])


def evaluate(folder, directory):
    exe = (folder / "damar.exe").resolve(strict=True)
    digest = hashlib.sha256(exe.read_bytes()).hexdigest()
    scores = json.loads((folder / "scores.json").read_text(encoding="utf-8"))
    if digest != scores["sha256"] or scores["composed"]["strict3"] != 400:
        raise ValueError("Need an independently solved full set for this build")
    history = folder / "semua-input.json"
    cases = official(directory, history)
    saved = json.loads(history.read_text(encoding="utf-8"))
    tasks = sorted(saved)
    records = [(key, entry, query, truth)
               for (key, entry), (query, truth) in zip(
                   ((key, entry) for key in tasks for entry in saved[key]),
                   cases, strict=True)]
    random.Random(943).shuffle(tasks)
    results = []
    # Keep all inputs belonging to a task on the same side of the split.
    for part in (0, 1):
        held = set(tasks[part::2])
        train = [v for v in records if v[0] not in held]
        test = [v for v in records if v[0] in held]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / "work"
            work.mkdir()
            answers = run(exe, root, work, [v[2] for v in train])
            confirmations = []
            for (_, prior, _, truth), doc in zip(train, answers, strict=True):
                if doc["candidates"] != prior["candidates"]:
                    raise ValueError("Different cold predictions")
                confirmations.append(dict(ticket=doc["ticket"], rank=rank(doc, truth)))
            feedback = run(exe, root, work, confirmations)
            if not all(r["status"] == "accepted" for r in feedback):
                raise ValueError("Missing confirmation")
            predictions = run(exe, root, work, [v[2] for v in test])
            for (key, prior, _, truth), doc in zip(test, predictions, strict=True):
                if grids(prior) != grids(doc):
                    raise ValueError("Candidate content changed during reranking")
                results.append((key, prior["rank"], rank(doc, truth), "preference" in doc))
    def first(col):
        return {key for key in tasks if all(row[col] == 1 for row in results if row[0] == key)}
    before, after = first(1), first(2)
    return dict(sha256=digest, tasks=len(tasks), inputs=len(results), folds=2,
                first_before=len(before), first_after=len(after),
                gained=len(after - before), lost=len(before - after),
                reranked_inputs=sum(row[3] for row in results),
                exact_recall=0, scope="disjoint task feedback on public evaluation split")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    print(json.dumps(evaluate(args.folder, args.directory), indent=2))
