"""Blind orientation benchmark. A peer gets only challenge.jsonl, never the seed or labels."""
import argparse
import base64
import hashlib
import json
import random
from pathlib import Path

from audit_cees import require, sha
from check_v10_vision import stimuli
from compare_perception import blind

CHOICES = ("kiri", "kanan", "kosong")


def summarize(rows):
    require(bool(rows), "Empty test")
    bins = [[0, 0., 0] for _ in range(10)]
    error = blanks = false = hits = 0
    for target, choice, confidence in rows:
        require(choice in CHOICES and target in CHOICES and type(confidence) in (float, int)
                and 0 <= confidence <= 100, "Invalid trial")
        p = confidence / 100
        correct = target == choice
        hits += correct
        blanks += target == "kosong"
        false += target == "kosong" and not correct
        error += (p - correct)**2
        b = bins[min(int(p*10), 9)]
        b[0] += 1
        b[1] += p
        b[2] += correct
    n = len(rows)
    require(blanks > 0, "Missing blank controls")
    return dict(n=n, correct=hits, accuracy=hits/n, false_positives=false,
                blanks=blanks, false_rate=false/blanks, brier=error/n,
                ece=sum(abs(c-k) for _, c, k in bins)/n, bins=bins)


def deck(seed, repeats):
    rng = random.Random(seed)
    batch = []
    for family in ("uniform", "gaussian"):
        for contrast in (18, 40, 72):
            for label, image in stimuli(rng, family, contrast, repeats):
                batch.append((label, image, family, contrast))
    rng.shuffle(batch)
    return batch


def identifier(image):
    return hashlib.sha256(image).hexdigest()


def export(batch, path):
    with path.open("xb") as f:
        for _, image, _, _ in batch:
            f.write((json.dumps(dict(id=identifier(image), gray120=base64.b64encode(image).decode()))
                     + "\n").encode())


def peer_rows(data, batch, challenge, build):
    require(data["challenge"] == challenge and data["build"] != build and
            isinstance(data["architecture"], str) and data["architecture"].strip() and
            isinstance(data["build"], str) and len(data["build"]) == 64 and
            all(c in "0123456789abcdef" for c in data["build"]), "Peer identity mismatch")
    responses = data["responses"]
    by_id = {x["id"]: x for x in responses}
    require(len(batch) == len(by_id) == len(responses) and
            set(by_id) == {identifier(b[1]) for b in batch}, "Mismatched peer trials")
    return [(t, by_id[identifier(img)]["choice"], by_id[identifier(img)]["confidence"])
            for t, img, _, _ in batch]


def evaluate(exe, old, design):
    require(design["fit_seed"] == 581221 and design["holdout"] == [729311,729312,729313]
            and design["triples_per_cell"] == 16, "Changed holdout")
    before, after, raw, runs = [], [], [], []
    for seed in design["holdout"]:
        batch = deck(seed, design["triples_per_cell"])
        images = [x[1] for x in batch]
        previous = blind(old, images)
        new = blind(exe, images)
        here = []
        for (label, _, _, _), x, y in zip(batch, previous, new, strict=True):
            require(y["raw_confidence"] == x["confidence"], "Raw score changed")
            before.append((label,x["choice"],x["confidence"]))
            raw.append((label,y["choice"],y["raw_confidence"]))
            here.append((label,y["choice"],y["confidence"]))
        after.extend(here)
        runs.append(dict(seed=seed, measures=summarize(here), by_cell=[
            dict(noise=f, contrast=c, measures=summarize([r for r, b in zip(here,batch)
                 if b[2:] == (f,c)])) for f in ("uniform","gaussian") for c in (18,40,72)]))
    a, b = summarize(raw), summarize(after)
    changed = sum(x[1] != y[1] for x,y in zip(before,after,strict=True))
    return dict(previous=summarize(before), calibration_removed=a, current=b, runs=runs,
                choices_changed=changed, passed=changed==0 and b["ece"]<=.10 and
                b["brier"]<a["brier"] and b["false_rate"]<=.05)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("exe",type=Path)
    p.add_argument("--previous",type=Path)
    p.add_argument("--design",type=Path)
    p.add_argument("--challenge",type=Path)
    p.add_argument("--seed",type=int)
    p.add_argument("--peer",type=Path)
    args = p.parse_args()
    exe = args.exe.resolve(strict=True)
    build = sha(exe)
    out = dict(build=build, evaluator=sha(Path(__file__)), grade=None, independence_verified=False)
    if args.challenge:
        require(args.seed is not None and args.seed not in (581221,729311,729312,729313),
                "Use a fresh private seed")
        batch = deck(args.seed,16)
        if not args.peer:
            export(batch,args.challenge)
            out.update(challenge=sha(args.challenge), count=len(batch))
        else:
            import tempfile
            with tempfile.TemporaryDirectory() as tmp:
                file = Path(tmp)/"deck"
                export(batch,file)
                require(sha(file)==sha(args.challenge), "Wrong challenge or seed")
            peer = json.loads(args.peer.read_bytes())
            rows = peer_rows(peer,batch,sha(args.challenge),build)
            rival = summarize(rows)
            predictions = blind(exe,[x[1] for x in batch])
            own = summarize([(x[0],r["choice"],r["confidence"])
                             for x,r in zip(batch,predictions,strict=True)])
            out.update(challenge=sha(args.challenge), peer_build=peer["build"],
                       architecture=peer["architecture"], peer=rival, damar=own,
                       accuracy_difference_pp=100*(own["accuracy"]-rival["accuracy"]))
    else:
        require(args.previous and args.design and not args.peer, "Need previous build and design")
        old = args.previous.resolve(strict=True)
        out.update(previous_build=sha(old), design=sha(args.design))
        out.update(evaluate(exe,old,json.loads(args.design.read_bytes())))
        require(sha(old)==out["previous_build"], "Changed reference binary")
    require(sha(exe)==build, "Build changed")
    print(json.dumps(out, indent=2, allow_nan=False))
    if out.get("passed") is False:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
