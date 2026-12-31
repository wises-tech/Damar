"""Paired interventions on synthetic wireframes. No participants or CEES grade."""
import hashlib
import json
import os
from pathlib import Path
import random
import subprocess
import sys
import tempfile

from check_cube import frame


def evaluate(exe):
    rng = random.Random(7211)
    records, payloads = [], []
    for _ in range(48):
        size = rng.randint(26, 53)
        offset = rng.randint(6, 22)
        x, y = rng.randint(3, 28), rng.randint(23, 45)
        # Same geometry, background noise and language for all three conditions.
        noise = [rng.randrange(32) for _ in range(14400)]
        for cue in (0, 1, None):
            pixels = frame(x, y, size, offset, cue)["pixels"]
            pixels = [v or n for v, n in zip(pixels, noise)]
            payloads.append(dict(pixels=pixels))
            records.append((x, y, offset, cue))
    probes = [dict(payloads[i], prompt=word) for i in range(6)
              for word in ("kiri", "kanan")]
    batch = payloads + probes + payloads[:6]
    with tempfile.TemporaryDirectory() as tmp:
        env = {k: v for k, v in os.environ.items() if not k.startswith("DAMAR_")}
        env.update(DAMAR_WORKSPACE=tmp, DAMAR_RUST_DATA_DIR=tmp)
        run = subprocess.run([exe, "continual", "cube-probe"], cwd=tmp, env=env,
                             input="".join(json.dumps(v)+"\n" for v in batch).encode(),
                             capture_output=True, check=True, timeout=120)
    replies = list(map(json.loads, run.stdout.splitlines()))
    if len(replies) != len(batch) or replies[:6] != replies[-6:]:
        raise ValueError("Missing responses or inconsistent repeated checkpoints")
    if not all(r["status"] == "invalid" for r in replies[len(records):-6]):
        raise ValueError("Language accepted by pixel-only probe")
    hits = [0, 0, 0]
    for row, stimulus, r in zip(records, payloads, replies):
        x, y, offset, cue = row
        if r.get("status") == "invalid":
            continue
        checkpoint = r["checkpoint"]
        if (checkpoint["pixels_hash"] != hashlib.sha256(bytes(stimulus["pixels"])).hexdigest()
                or r["report"]["checkpoint"] != r["mark"]["checkpoint"]
                or r["dispatch"] is not False):
            raise ValueError("Inconsistent checkpoint")
        expected = None if cue is None else [x+cue*offset, y-cue*offset]
        if (r["report"]["face"] == {0: "kiri", 1: "kanan", None: None}[cue]
                and r["mark"]["front_top_left"] == expected):
            hits[2 if cue is None else cue] += 1
    return dict(scope="synthetic_cue_intervention", geometries=48,
                joint_left=hits[0], joint_right=hits[1], abstained=hits[2],
                rejected_prompts=len(probes), repeat_consistency=6,
                fixed_face_baseline_on_balanced_cues=0.5,
                readout_protocol="shared_state_two_readouts", grade=None)


if __name__ == "__main__":
    result = evaluate(Path(sys.argv[1]).resolve(strict=True))
    print(json.dumps(result, indent=2))
    if min(result[k] for k in ("joint_left", "joint_right", "abstained")) != 48:
        raise SystemExit(1)
