"""Measure transfer to larger, randomly recolored grids with isolated CLI runs."""
import argparse
import hashlib
import json
from pathlib import Path
from random import Random

from check_arc_intervention import run


def sample(rng, family, n):
    colors = rng.sample(range(1, 10), n)
    width = 2 * n + 3
    g = [[0] * width for _ in range(width)]
    if family == "nested":
        k = 2 * n - 1
        for i, ink in enumerate(colors):
            left = rng.randrange(width - k + 2 * i + 1)
            g[2 * i][left:left + k - 2 * i] = [ink] * (k - 2 * i)
        y = [[colors[min(i, j, k - i - 1, k - j - 1)] for j in range(k)] for i in range(k)]
    elif family == "counts":
        slots = [(i, j) for i in range(0, width, 3) for j in range(0, width, 3)]
        rng.shuffle(slots)
        for count, ink in enumerate(colors, 1):
            for _ in range(count):
                i, j = slots.pop()
                g[i][j] = ink
                if j + 1 < width and rng.randrange(2):
                    g[i][j + 1] = ink
        y = [[ink] * k + [0] * (n - k) for k, ink in enumerate(colors, 1)]
    elif family == "tiles":
        block = n
        g = [[0] * (3 * block) for _ in range(3 * block)]
        y = [rng.sample(range(1, 10), 3) for _ in range(3)]
        for i in range(3):
            for j in range(3):
                g[i * block + rng.randrange(block)][j * block + rng.randrange(block)] = y[i][j]
    elif family == "unique":
        # Each multicolored domino occurs twice apart from one. Vary placement.
        tiles = [[c, colors[(i + 1) % n]] for i, c in enumerate(colors)]
        single = rng.randrange(n)
        pieces = tiles + [t for i, t in enumerate(tiles) if i != single]
        rng.shuffle(pieces)
        for pos, piece in enumerate(pieces):
            i, j = 2 * (pos // 2), (pos % 2) * (n + 1)
            g[i][j:j + 2] = piece
        y = [tiles[single]]
    else:
        raise ValueError(family)
    return dict(input=g, output=y)


def measure(exe, seed):
    rng = Random(seed)
    cases = []
    for family in ("nested", "counts", "tiles", "unique"):
        for _ in range(30):
            train = [sample(rng, family, n) for n in (2, 3, 4)]
            probe = sample(rng, family, rng.choice((5, 6)))
            cases.append((family, dict(train=train, input=probe["input"]), probe["output"]))
    batch = "".join(json.dumps(t) + "\n" for _, t, _ in cases).encode()
    docs = run(exe, batch, "composed")
    groups = {}
    for (family, _, truth), doc in zip(cases, docs, strict=True):
        grids = [c["grid"] for c in doc["candidates"]]
        if doc["status"] in ("recalled", "invalid") or not 1 <= len(grids) <= 3:
            raise ValueError("Unexpected prediction source or candidate budget")
        counts = groups.setdefault(family, dict(first=0, top3=0, cases=0))
        counts["cases"] += 1
        counts["first"] += grids[0] == truth
        counts["top3"] += truth in grids
    return dict(seed=seed, scope="synthetic_only", groups=groups,
                sha256=hashlib.sha256(exe.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("exe", type=Path)
    parser.add_argument("--seed", type=int, default=916152)
    args = parser.parse_args()
    print(json.dumps(measure(args.exe.resolve(strict=True), args.seed), indent=2))

