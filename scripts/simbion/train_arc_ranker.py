"""Fit only aggregate ranking weights from the original ARC training split."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import numpy as np


def generate(exe, tasks, mode):
    payload = ''.join(json.dumps(dict(train=c['train'], input=c['test'][0]['input']))+'\n' for c in tasks)
    with tempfile.TemporaryDirectory() as folder:
        env = dict(os.environ, DAMAR_WORKSPACE=folder, DAMAR_RUST_DATA_DIR=folder)
        result = subprocess.run([exe, 'continual', 'induce', mode], input=payload.encode(),
                                capture_output=True, check=True, cwd=folder, env=env, timeout=600)
    replies = [json.loads(row) for row in result.stdout.splitlines()]
    assert len(replies) == len(tasks)
    return replies


def fit(docs, cases):
    # A pairwise logistic update penalizes competing hypotheses above
    # the correct program. Each task carries the same total weight.
    diffs, mass = [], []
    for doc, case in zip(docs, cases, strict=True):
        rows = [v for v in doc['candidates'] if 'features' in v]
        target = case['test'][0]['output']
        pos = next((v for v in rows if v['grid'] == target), None)
        if not pos or len(rows) == 1:
            continue
        for neg in rows:
            if neg is not pos:
                diffs.append(np.array(pos['features']) - neg['features'])
                mass.append(1 / (len(rows)-1))
    if not diffs:
        raise ValueError('No contrasting candidates')
    x, w = np.array(diffs), np.array(mass)
    theta = np.zeros(x.shape[1])
    for step in range(500):
        error = 1 / (1 + np.exp(np.clip(x @ theta, -40, 40)))
        theta += 0.35 * (x.T @ (w*error) / w.sum() - 0.015*theta)
    print('informative tasks', round(w.sum()), 'contrasts', len(diffs), 'weights', len(theta))
    return theta


def score(docs, cases, weights):
    ranks = []
    for d, c in zip(docs, cases, strict=True):
        options = list(d['candidates'])
        if weights is not None and options and 'features' in options[0]:
            options.sort(key=lambda x: -np.dot(weights, x['features']))
        ranks.append(next((i for i, x in enumerate(options[:3], 1)
                           if x['grid'] == c['test'][0]['output']), 0))
    return ranks.count(1), sum(bool(i) for i in ranks)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('exe', type=Path)
    p.add_argument('data', type=Path)
    p.add_argument('out', type=Path)
    args = p.parse_args()
    paths = sorted((args.data/'training').glob('*.json')) or sorted(args.data.glob('training-*.json'))
    if len(paths) != 400:
        raise ValueError('Expected 400 training tasks')
    cases = [json.loads(p.read_text()) for p in paths]
    docs = generate(args.exe.resolve(), cases, 'pool')
    # Each fold is excluded entirely from its own ranker training.
    scores = []
    for fold in range(5):
        subset = lambda a, test: [v for i, v in enumerate(a) if (i%5 == fold) == test]
        weights = fit(subset(docs, False), subset(cases, False))
        scores.append(score(subset(docs, True), subset(cases, True), weights))
    print('training split, unranked', score(docs,cases,None), 'out-of-fold', np.sum(scores, axis=0))
    weights = fit(docs, cases)
    packed = '&'+json.dumps(weights.tolist(), allow_nan=False)+'\n'
    with args.out.open('x', encoding='ascii', newline='\n') as f:
        f.write(packed)
    print('frozen weights', hashlib.sha256(packed.encode()).hexdigest())


if __name__ == '__main__':
    main()
