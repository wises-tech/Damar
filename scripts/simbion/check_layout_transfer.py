"""Generate unseen variations without ARC files, IDs, predictions or answer keys."""
import argparse
import hashlib
import json
from pathlib import Path
from random import Random

from check_arc_intervention import run


def example(rng, kind, n):
    a, b, c, d = rng.sample(range(1, 10), 4)
    x = [[0] * n for _ in range(n)]
    z = [row.copy() for row in x]
    if kind == "drain":
        x[-1] = z[-1] = [a] * n
        for j in rng.sample(range(n), n // 3):
            i = rng.randrange(1, n - 2)
            x[i][j] = rng.choice((b, c, d))
            for row in z[i:-1]:
                row[j] = x[i][j]
        if rng.randrange(2):
            x, z = [list(map(list, zip(*g))) for g in (x, z)]
    elif kind == "nearest":
        x[0] = z[0] = [a] * n
        x[-1] = z[-1] = [b] * n
        for j in rng.sample(range(n), n // 2):
            i = rng.randrange(2, n // 2)
            if rng.randrange(2):
                i = n - i - 1
            x[i][j] = z[i][j] = c
            if i < n // 2:
                z[i - 1][j] = a
            else:
                z[i + 1][j] = b
    elif kind == "gates":
        i = rng.randrange(2, n - 3)
        x[i] = [a] * n
        z[i] = [a] * n
        for j in rng.sample(range(1, n - 1, 2), 2):
            x[i][j] = 0
            x[-1][j] = rng.choice((b, c))
            for k, row in enumerate(z):
                row[j] = a if k <= i else x[-1][j]
    elif kind == "legend":
        key = {a: b, b: a, c: d, d: c}
        x[0][:2] = z[0][:2] = [a, b]
        x[1][:2] = z[1][:2] = [c, d]
        for _ in range(n * 2):
            i, j = rng.randrange(3, n), rng.randrange(3, n)
            x[i][j] = rng.choice(list(key))
            z[i][j] = key[x[i][j]]
    elif kind == "word":
        word = rng.sample(range(1, 10), 4)
        x[-1][:4] = z[-1][:4] = word
        for i in range(1, n - 2, 2):
            left, k = rng.randrange(n - 3), rng.randrange(4)
            x[i][left + k] = word[k]
            z[i][left:left + 4] = word
    elif kind == "anchor":
        i, j = rng.randrange(1, n // 2), rng.randrange(1, n // 2)
        y, q = rng.randrange(n // 2 + 2, n - 1), rng.randrange(n // 2 + 2, n - 1)
        x[i][j] = z[i][j] = x[y][q] = a
        for dy, dx, v in [(1, 0, b), (0, 1, c), (-1, 1, d)]:
            x[i + dy][j + dx] = z[i + dy][j + dx] = z[y + dy][q + dx] = v
    elif kind == "stairs":
        y = q = 0
        for left, v in zip((0, n // 3, 2 * n // 3), (a, b, c)):
            w, h = rng.randrange(1, n // 3), rng.randrange(2, n // 3 + 1)
            for i in range(h):
                x[n - h + i][left:left + w] = [v] * w
                z[y + i][q:q + w] = [v] * w
            y += h - 1
            q += w - 1
    elif kind == "pairs":
        x[0][:2], x[2][:2] = [a, b], [c, d]
        z = []
        for i in range(4, n):
            row = [rng.choice([b, d]) for _ in range(n - 3)]
            x[i][2:n - 1] = row
            z.append([a if v == b else c for v in row])
    elif kind == "reflect":
        k = n // 2
        x[k] = z[k] = [c] * n
        for i in range(1, k):
            for v, j in zip((a, b), rng.sample(range(n), 2)):
                x[i][j] = z[2 * k - i][j] = v
                z[i][j] = b if v == a else a
    elif kind == "centroid":
        mid = n // 2
        for i, j in [(0, 0), (mid, 0), (0, mid), (mid, mid)]:
            x[i][j] = z[i][j] = a
        for i, j in [(0, 0), (0, mid), (mid, 0), (mid, mid)]:
            y, q = i + rng.randrange(1, mid - 1), j + rng.randrange(1, mid - 1)
            for u, v in [(0, 0), (1, 0), (1, 1)]:
                x[y + u][q + v] = b
                z[i + (mid - 1) // 2 + u][j + (mid - 1) // 2 + v] = b
    elif kind == "alignment":
        b, c = rng.sample([1, 2, 3, 4, 5, 6, 7, 9], 2)
        for col, value in [(0, b), (3, c), (6, 8)]:
            top = rng.randrange(n - 2)
            for i in range(2):
                x[top + i][col:col + 2] = [value] * 2
            if col == 6:
                level = top
        for i in range(level, level + 2):
            z[i][:2], z[i][3:5], z[i][6:8] = [b] * 2, [c] * 2, [8] * 2
    elif kind == "channel":
        a = rng.choice([1, 3, 4, 5, 6, 7, 8, 9])
        y = rng.randrange(1, n - 4)
        q = rng.randrange(1, n - 4)
        j = q + rng.choice((1, 2))
        for i in range(y, y + 4):
            for k in range(q, q + 4):
                if (i in (y, y + 3) or k in (q, q + 3)) and (i, k) != (y, j):
                    x[i][k] = z[i][k] = a
                else:
                    z[i][k] = 2
        for i in range(y):
            z[i][j] = 2
    elif kind == "delimiters":
        b, c = rng.sample([2, 3, 4, 5, 6, 7, 9], 2)
        z = []
        width = n // 2
        for i in sorted(rng.sample(range(n), n // 2)):
            j = rng.randrange(n - width - 1)
            row = [rng.choice((0, b, c)) for _ in range(width)]
            x[i][j:j + width + 2] = [1, *row, 8]
            z.append(row)
    elif kind == "overlay":
        x = [[c] * n for _ in range(n)]
        k = (n - 3) // 2
        z = [[0] * k for _ in range(k)]
        for i in range(k):
            for j in range(k):
                v = rng.choice((a, b, 0))
                z[i][j] = v
                x[i + 1][j + 1] = a if v == a else 0
                x[i + 1][k + j + 2] = b if v == b else 0
    else:
        raise ValueError(kind)
    return dict(input=x, output=z)


def measure(exe, seed, projection=False):
    rng = Random(seed)
    cases = []
    kinds = ("drain", "nearest", "gates") if projection else (
        "legend", "word", "anchor", "stairs", "pairs", "reflect",
        "centroid", "alignment", "channel", "delimiters", "overlay")
    for kind in kinds:
        for _ in range(20):
            train = [example(rng, kind, n) for n in (9, 11, 13)]
            probe = example(rng, kind, rng.choice((15, 17, 19)))
            cases.append((kind, dict(train=train, input=probe["input"]), probe["output"]))
    batch = "".join(json.dumps(case) + "\n" for _, case, _ in cases).encode()
    groups = {}
    for (kind, _, target), reply in zip(cases, run(exe, batch, "composed"), strict=True):
        choices = [candidate["grid"] for candidate in reply["candidates"]]
        if reply["status"] in ("invalid", "recalled") or not 1 <= len(choices) <= 3:
            raise ValueError("Expected fresh induction")
        group = groups.setdefault(kind, dict(first=0, top3=0, cases=0))
        group["cases"] += 1
        group["first"] += target == choices[0]
        group["top3"] += target in choices
    return dict(groups=groups, seed=seed, scope="synthetic_only",
                sha256=hashlib.sha256(exe.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("exe", type=Path)
    parser.add_argument("--seed", type=int, default=936517)
    parser.add_argument("--projection", action="store_true")
    args = parser.parse_args()
    print(json.dumps(measure(args.exe.resolve(strict=True), args.seed, args.projection), indent=2))
