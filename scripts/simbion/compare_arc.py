"""Compare first test case per ARC-AGI-1 task with the published H-ARC protocol."""
from pathlib import Path
import argparse
import json
import random
import subprocess
import tempfile
import os


def evaluate(exe, requests, labels, mode, ids, output):
    with tempfile.TemporaryDirectory() as tmp:
        env = {k: v for k, v in os.environ.items() if not k.startswith("DAMAR_")}
        env.update(DAMAR_WORKSPACE=tmp, DAMAR_RUST_DATA_DIR=tmp)
        result = subprocess.run([exe, "continual", "induce", mode], input=requests,
                                cwd=tmp, env=env, capture_output=True, check=True, timeout=300)
    answers = [json.loads(line) for line in result.stdout.splitlines()]
    ranks = []
    for doc, truth in zip(answers, labels, strict=True):
        assert doc["status"] != "invalid" and len(doc["candidates"]) <= 3
        predictions = [x["grid"] for x in doc["candidates"]]
        ranks.append(predictions.index(truth)+1 if truth in predictions else 0)
    if output and mode == "composed":
        payload = {key: dict(rank=rank or None, **doc)
                   for key, rank, doc in zip(ids, ranks, answers, strict=True)}
        if len(payload) != len(answers):
            raise ValueError("Duplicate case id")
        with output.open("x", encoding="utf-8") as stream:
            json.dump(payload, stream, separators=(",", ":"))
    print(mode, "first", ranks.count(1), "top3", sum(bool(x) for x in ranks),
          "estimates", sum(r["status"] == "estimate_only" for r in answers),
          "estimate_hits", sum(r["status"] == "estimate_only" and bool(k)
                               for r, k in zip(answers, ranks)),
          "abstentions", sum(r["status"] == "abstain" for r in answers), flush=True)
    return [int(bool(x)) for x in ranks]


def interval(values):
    rng = random.Random(712)
    scores = sorted(sum(rng.choices(values, k=len(values))) / len(values)
                    for _ in range(10000))
    return scores[249], scores[9749]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--output", type=Path, help="New JSON file for predictions and ranks")
    parser.add_argument("--split", choices=["training", "evaluation"], default="evaluation")
    args = parser.parse_args()
    paths = sorted((args.folder/args.split).glob("*.json")) or sorted(args.folder.glob(args.split+"-*.json"))
    if len(paths) != 400:
        raise ValueError("Expected 400 ARC-AGI-1 tasks")
    cases = [json.loads(p.read_text()) for p in paths]
    requests = "".join(json.dumps(dict(train=c["train"], input=c["test"][0]["input"]))+"\n"
                       for c in cases).encode()
    labels = [c["test"][0]["output"] for c in cases]
    ids = [p.stem.removeprefix(args.split+"-") for p in paths]
    a, b = [evaluate(args.exe.resolve(strict=True), requests, labels, mode, ids, args.output)
            for mode in ("baseline", "composed")]
    delta = [y-x for x, y in zip(a, b)]
    print(args.split, "n", len(b), "gains", delta.count(1), "losses", delta.count(-1),
          "bootstrap 95% by task", interval(b), "paired delta", interval(delta))


if __name__ == "__main__":
    main()
