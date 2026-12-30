"""Blind synthetic transfer checks for spatial ARC operators. No ARC data required."""
import argparse
import hashlib
import json
from pathlib import Path
from random import Random

from check_arc_intervention import run


def example(rng, family, n):
    g = [[0] * n for _ in range(n)]
    a, b, c = rng.sample(range(1, 10), 3)
    z = [row.copy() for row in g]
    if family == "frame":
        h, w = rng.randrange(3, n - 4), rng.randrange(3, n - 4)
        top, left = rng.randrange(1, n - h - 1), rng.randrange(1, n - w - 1)
        z = [[rng.choice([0, b, c]) for _ in range(w)] for _ in range(h)]
        g[top - 1][left - 1:left + w + 1] = [a] * (w + 2)
        g[top + h][left - 1:left + w + 1] = [a] * (w + 2)
        for i, row in enumerate(z):
            g[top + i][left - 1:left + w + 1] = [a, *row, a]
        g[0][0] = c
    elif family == "conditional_join":
        # Complementary and overlapping examples require different outputs.
        w = n // 2
        first = [[rng.choice((0, a)) for _ in range(w)] for _ in range(n)]
        second = [[0 if v else b for v in row] for row in first]
        if n % 4 == 0:
            first[0][0], second[0][0] = a, b
            z = first
        else:
            z = [[v or b for v in row] for row in first]
        g = [x + [c] + y for x, y in zip(first, second)]
    elif family == "translation":
        for y in (1, n - 2):
            length = rng.randrange(1, n // 2)
            start = rng.randrange(n - 2 * length + 1)
            ink = a if y == 1 else b
            for j in range(start, start + length):
                g[y][j] = z[y][j + length] = ink
    elif family == "route":
        # A wall with one opening forces two right-angle turns.
        start = rng.randrange(1, n // 2)
        gap = rng.randrange(n // 2 + 1, n)
        for y in range(n):
            for x in range(2, n - 2):
                if y != gap:
                    g[y][x] = z[y][x] = 1
        for x in (1, n - 2):
            for y in range(start, gap):
                z[y][x] = 4
            g[start][x] = z[start][x] = 7
        z[gap][1:n-1] = [4] * (n - 2)
    elif family == "scale":
        top = n // 2 - 1
        tile = [[a, c], [b, a]]
        for y, row in enumerate(tile):
            g[top + y][:2] = row
        left, size = 0, 1
        while left < n:
            for i in range(n // 2 - size, n // 2 + size):
                for j in range(left, min(n, left + size * 2)):
                    if 0 <= i < n:
                        z[i][j] = tile[(i - n // 2 + size) // size][(j - left) // size]
            left += 2 * size
            size *= 2
    elif family == "vector":
        step = rng.randrange(2, n // 3)
        start = rng.randrange(max(1, n - 3 * step))
        col = rng.randrange(n)
        for k, y in enumerate(range(start, n, step)):
            if k < 3:
                g[y][col] = z[y][col] = 8
            else:
                z[y][col] = 2
    elif family == "nearest_edges":
        for y, x, ink in [(rng.randrange(1, n // 2), rng.randrange(1, n // 2), a),
                          (rng.randrange(n // 2, n - 1), rng.randrange(n // 2, n - 1), b)]:
            g[y][x] = ink
            for i in range(0, y + 1) if y < n // 2 else range(y, n):
                z[i][x] = ink
            for j in range(0, x + 1) if x < n // 2 else range(x, n):
                z[y][j] = ink
    else:
        raise ValueError(family)
    return {"input": g, "output": z}


def measure(exe, seed):
    rng = Random(seed)
    cases = []
    for family in ("translation", "route", "scale", "vector", "nearest_edges",
                   "frame", "conditional_join"):
        for _ in range(20):
            train = [example(rng, family, n) for n in (10, 12, 14)]
            probe = example(rng, family, rng.choice((16, 18, 20)))
            cases.append((family, dict(train=train, input=probe["input"]), probe["output"]))
    payload = "".join(json.dumps(d) + "\n" for _, d, _ in cases).encode()
    docs = run(exe, payload, "composed")
    groups = {}
    for (family, _, truth), doc in zip(cases, docs, strict=True):
        candidates = doc["candidates"]
        if doc["status"] in ("invalid", "recalled") or not 1 <= len(candidates) <= 3:
            raise ValueError("Unexpected induction mode")
        row = groups.setdefault(family, dict(first=0, top3=0, cases=0))
        row["cases"] += 1
        row["first"] += candidates[0]["grid"] == truth
        row["top3"] += any(c["grid"] == truth for c in candidates)
    return dict(scope="synthetic_only", seed=seed, groups=groups,
                sha256=hashlib.sha256(exe.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("exe", type=Path)
    parser.add_argument("--seed", type=int, default=540219)
    args = parser.parse_args()
    print(json.dumps(measure(args.exe.resolve(strict=True), args.seed), indent=2))

