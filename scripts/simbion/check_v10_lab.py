"""Exercise the real CLI on generated perspective tasks, without an API or human data."""
import json
from pathlib import Path
import sys
import tempfile

from audit_cees import WIDTH, equivalence, human_comparison, require, reviews, sha
from check_release import invoke


def controls(root, exe):
    # Numerical boundary checks, not participant observations.
    margins = dict.fromkeys(WIDTH, 0.1)
    zero = dict.fromkeys(WIDTH, 0.0)
    require(not any(x["within"] for x in equivalence([zero]*2, margins).values()),
            "Small-sample error")
    require(all(x["within"] for x in equivalence([zero]*10000, margins).values()),
            "Interval error")
    require(not equivalence([dict(zero, accuracy=0.2)]*10000, margins)["accuracy"]["within"],
            "Failed rejection")
    require(len(reviews(None, sha(exe))["missing"]) == 15, "Incomplete theory grid")
    changed = root / "changed.json"
    changed.write_text("{}", encoding="utf8")
    try:
        human_comparison(exe, changed, "0"*64, root)
    except ValueError as error:
        require(str(error) == "Changed protocol", "Wrong error")
    else:
        raise AssertionError("Changed protocol accepted")


def run(exe, root):
    controls(root, exe)
    workspace = root / "work"
    workspace.mkdir()
    profile = root / "profile"

    def cycle(text):
        state = invoke(exe, workspace, profile, "mind", text)
        require(state["mode"] == "ADVISORY" and state["phenomenal_status"] == "OPEN_HYPOTHESIS",
                "Status changed")
        return state["mind"]

    prefix = "simulasi kognitif perspektif "
    base = cycle("status diri")
    tested = 0
    for i in range(4):
        who, other, item = f"n{i}", f"m{i}", f"obj{i}"
        for gone in [False, True]:
            leave = f"pergi {who}; " if gone else ""
            script = (f"hadir {who}; hadir {other}; lokasi {item} kotak; {leave}"
                      f"lokasi {item} rak; hadir {who}; tanya {who} ")
            for level, query in [(1, item), (2, f"{other} {item}")]:
                snapshot = cycle(prefix + script + query)
                task = snapshot["perspective_task"]
                require(task["divergent"] == gone and task["actual"] == "rak"
                        and task["level"] == level and task["dispatch"] is False
                        and task["belief"] == ("kotak" if gone else "rak"), "Perspective mismatch")
                require(snapshot["subject"] == base["subject"], "Identity changed")
                tested += 1
    interventions = 0
    for i in range(8):
        start = f"hadir ana; hadir budi; lokasi benda{i} laci; "
        for distracted in (False, True):
            view = "abaikan ana; " if distracted else ""
            story = start + view + f"lokasi benda{i} meja; fokus ana; pesan budi ana benda{i} rak; "
            person = cycle(prefix + story + f"tanya ana benda{i}")["perspective_task"]
            require(person["actual"] == "meja" and person["belief"] == ("laci" if distracted else "meja")
                    and person["message"]["claimed_location"] == "rak"
                    and person["message"]["contradicts_observation"] is True,
                    "Claim was confused with an observation")
            prior = cycle(prefix + start + f"tanya ana benda{i}")["perspective_task"]
            if not distracted:
                require(person["without_last_observation"] == prior["belief"],
                        "Counterfactual mismatch")
            nested = cycle(prefix + story + f"tanya budi ana benda{i}")["perspective_task"]
            require(nested["belief"] == person["belief"] and "message" not in nested,
                    "Private message leaked into nested observation")
            interventions += 1
    missing = cycle(prefix+"lokasi tas rak; hadir mira; tanya mira tas")
    require(missing["perspective_task"]["belief"] is None, "Unobserved location inferred")
    invalid = cycle(prefix+"hadir a; buka file; tanya a tas")
    require(invalid["perspective_task"]["status"] == "invalid", "Invalid action accepted")
    final = cycle("status diri")
    require(final["memory"] == base["memory"] and final.get("continuity") == base.get("continuity")
            and "perspective_task" not in final and not list(workspace.iterdir()),
            "Simulation persisted or acted")
    return dict(scope="synthetic_only", build=sha(exe), perspective_cases=tested, attention_and_claim_cases=interventions,
                hidden_unknown=True, rejected_invalid=True, stable_subject=True,
                simulation_persisted=False, participant_count=0, grade=None)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        print(json.dumps(run(Path(sys.argv[1]).resolve(strict=True), Path(temp)), indent=2))
