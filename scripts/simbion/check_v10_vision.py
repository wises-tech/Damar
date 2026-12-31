"""Paired detector regression under synthetic noise. No human measurements."""
import argparse
import json
from pathlib import Path
import random

from audit_cees import require, sha
from compare_perception import blind


def stimuli(rng, family, contrast, repeats):
    # Paired images and labels stay in the evaluator. Only pixels cross stdin.
    for _ in range(repeats):
        slope = rng.uniform(0.15, 0.85)
        cx, cy = rng.randrange(41, 79), rng.randrange(45, 75)
        height = rng.randrange(16, 31)
        if family == "uniform":
            pixels = bytearray(rng.choices(range(34, 183), k=14400))
        else:
            pixels = bytearray(max(0, min(255, round(rng.gauss(108, 42)))) for _ in range(14400))
        for name, direction in [("kiri", -1), ("kanan", 1), ("kosong", 0)]:
            image = pixels.copy()
            if direction:
                for y in range(cy-height, cy+height+1):
                    line = cx-direction*(y-cy)*slope
                    for x in range(round(line)-2, round(line)+3):
                        if abs(x-line) < 1.6:
                            i = y*120+x
                            image[i] = min(255, image[i]+contrast)
            yield name, image


def evaluate(old, new, seed, repeats):
    rng = random.Random(seed)
    groups = []
    for family in ("uniform", "gaussian"):
        for contrast in (18, 40, 72):
            samples = list(stimuli(rng, family, contrast, repeats))
            pics = [x[1] for x in samples]
            a, b = blind(old, pics), blind(new, pics)
            row = dict(noise=family, signal=contrast, n=len(samples), blanks=repeats,
                       first=0, revised=0, gained=0, lost=0, extra_false=0, false=0)
            for (label, _), x, y in zip(samples, a, b, strict=True):
                correct, updated = x["choice"] == label, y["choice"] == label
                row["first"] += correct
                row["revised"] += updated
                row["gained"] += int(updated and not correct)
                row["lost"] += int(correct and not updated)
                row["extra_false"] += int(label == "kosong" and correct and not updated)
                row["false"] += int(label == "kosong" and not updated)
                if y["tail_override"] or y.get("fine_override"):
                    require(y["synthetic_calibration"] is None, "Unjustified calibration")
                    prior_override = x.get("tail_override") or x.get("fine_override")
                    unchanged = prior_override and x["choice"] == y["choice"]
                    require(x["choice"] == "kosong" or unchanged, "Unexpected override")
            groups.append(row)
    return dict(scope="synthetic_only", before=sha(old), after=sha(new),
                seed=seed, results=groups, grade=None)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--seed", type=int, default=2027101)
    parser.add_argument("--repeats", type=int, default=32)
    args = parser.parse_args()
    require(1 <= args.repeats <= 128, "Invalid test size")
    print(json.dumps(evaluate(args.before.resolve(strict=True), args.after.resolve(strict=True),
                              args.seed, args.repeats), indent=2))
