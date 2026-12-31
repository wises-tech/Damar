"""CEES evidence checks. Never awards a consciousness grade or invents participants."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import statistics

from compare_perception import blind, metrics
from perception_pilot import load_session, trials


WIDTH = dict(accuracy=2, false_positive=2, calibration=2, session_drift=2,
             clarity_minus_accuracy=4, second_session=2)
LEVELS = ("behavior", "computation", "intrinsic_causality", "organism", "environment")
THEORIES = ("GWT", "HOT", "PP")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def timestamp(s):
    t = datetime.fromisoformat(s)
    require(t.tzinfo is not None, "Timestamp must include offset")
    return t


def validate_margins(margins):
    require(isinstance(margins, dict) and set(margins) == set(WIDTH), "Incomplete margin registry")
    for key, width in WIDTH.items():
        margin = margins[key]
        require(type(margin) in (float, int) and 0 < margin < width / 2,
                "Invalid equivalence margin")


def equivalence(differences, margins):
    """Simultaneous 95% bounded-mean intervals, one pair per independent person."""
    require(len(differences) >= 2, "Missing paired participants")
    validate_margins(margins)
    result = {}
    for key, width in WIDTH.items():
        margin = margins[key]
        values = [x[key] for x in differences]
        require(all(abs(x) <= width / 2 for x in values), "Out-of-range difference")
        avg = statistics.mean(values)
        radius = width * math.sqrt(math.log(2 * len(WIDTH) / .05) / (2 * len(values)))
        result[key] = dict(difference=avg, interval=[avg-radius, avg+radius],
                           within=abs(avg)+radius < margin, margin=margin)
    return result


def human_comparison(exe, protocol, registered_sha, folder):
    raw = protocol.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == registered_sha, "Changed protocol")
    spec = json.loads(raw)
    require(spec["build"] == sha(exe), "Changed build")
    for name in ("perception_pilot.py", "compare_perception.py", "audit_cees.py"):
        require(spec["scripts"][name] == sha(Path(__file__).with_name(name)), "Changed script")
    require(all(isinstance(spec[k], str) and spec[k].strip() for k in
                ("consent_record", "registration", "pilot_report", "sampling_plan")),
            "Missing external documentation references")
    validate_margins(spec["margins"])
    cutoff = timestamp(spec["registered_at"])
    codes = spec["codes"]
    require(isinstance(codes, list) and len(codes) >= 2
            and all(re.fullmatch("[A-Za-z0-9]{6,12}", c) for c in codes)
            and len({c.lower() for c in codes}) == len(codes), "Invalid cohort")
    expected = {f"{c}-{n}.json" for c in codes for n in (1, 2)}
    require({p.name for p in folder.glob("*.json")} == expected, "Incomplete or unexpected cohort")
    # Validate ALL human data before sending any stimulus to the detector.
    sessions = []
    for c in codes:
        pair = []
        last = cutoff
        for n in (1, 2):
            data, _ = load_session(folder / f"{c}-{n}.json")
            require(data["code"] == c and data["session"] == n and
                    data["script"] == spec["scripts"]["perception_pilot.py"], "Session mismatch")
            stamp = timestamp(data["utc"])
            require(last < stamp <= datetime.now(timezone.utc), "Invalid session chronology")
            last = stamp
            pair.append(data["rows"])
        sessions.append((c, metrics(pair)))
    differences = []
    for c, person in sessions:
        predicted = []
        for session in (1, 2):
            stimuli = list(trials(c, session))
            outputs = blind(exe, [x[2] for x in stimuli])
            predicted.append([dict(target=t, **r) for (t, _, _), r in
                              zip(stimuli, outputs, strict=True)])
        model = metrics(predicted)
        differences.append({k: model[k]-person[k] for k in WIDTH})
    require(sha(exe) == spec["build"], "Binary changed during measurement")
    scores = equivalence(differences, spec["margins"])
    return dict(scope="matched_orientation_only", participants=len(codes), measures=scores,
                all_within=all(x["within"] for x in scores.values()),
                external_documents_authenticated=False, protocol=registered_sha)


def reviews(path, build):
    required = {(t, level) for t in THEORIES for level in LEVELS}
    seen = set()
    if path:
        for entry in json.loads(path.read_text(encoding="utf8")):
            cell = (entry["theory"], entry["level"])
            require(cell in required and cell not in seen and entry["build"] == build,
                    "Duplicate, invalid or mismatched review")
            require(all(isinstance(entry.get(k), str) and entry[k].strip() for k in
                        ("reviewer", "report", "result", "limitations", "negative_findings")),
                    "Missing evidence fields")
            seen.add(cell)
    return dict(provided=len(seen), missing=sorted(required-seen), independence_verified=False)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("exe", type=Path)
    p.add_argument("--protocol", type=Path)
    p.add_argument("--registered-sha")
    p.add_argument("--cohort", type=Path)
    p.add_argument("--reviews", type=Path)
    a = p.parse_args()
    exe = a.exe.resolve(strict=True)
    build = sha(exe)
    human = dict(participants=0, status="not_provided")
    if any((a.protocol, a.registered_sha, a.cohort)):
        require(all((a.protocol, a.registered_sha, a.cohort)), "Need protocol, digest and cohort")
        human = human_comparison(exe, a.protocol, a.registered_sha, a.cohort)
    print(json.dumps(dict(build=build, E7_11="requires_separate_review", E7_12=human,
                          C6=reviews(a.reviews, build), grade=None, subjective_experience=None),
                     indent=2))


if __name__ == "__main__":
    main()
