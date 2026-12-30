"""V9 functional interventions. Only temporary profile data is written."""
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import time

from check_release import invoke


def evaluate(exe, root):
    data = root / "profile"
    owner, other = root / "owner", root / "other"
    owner.mkdir()
    other.mkdir()

    def cycle(task="periksa file", workspace=owner):
        value = invoke(exe, workspace, data, "mind", task)
        assert value["schema"] == "damar.core_state.v9"
        assert value["mode"] == "ADVISORY"
        assert value["phenomenal_status"] == "OPEN_HYPOTHESIS"
        assert value["mind"]["available"]
        return value

    first = cycle()
    subject = first["mind"]["subject"]
    assert first["mind"]["memory"] == []
    assert first["mind"]["goal"]["scope"] == "synthetic_only"
    assert first["mind"]["imagination"]["files"]["strategy"] == "seek_evidence"
    db = sqlite3.connect(next((data / "continual-v1").glob("*.sqlite")))
    try:
        now = int(time.time() * 1000)
        for index in range(6):
            db.execute("INSERT INTO reflections VALUES(?, 'files', ?, 'pass', 'file_readback', NULL)",
                       (f"test-{index}", now-index-1))
        db.commit()
        quiet = cycle("periksa file private-prompt")
        assert "private-prompt" not in json.dumps(quiet)
        assert quiet["mind"]["subject"] == subject
        assert quiet["perspective_binding_id"] != first["perspective_binding_id"]
        assert quiet["mind"]["imagination"]["files"]["strategy"] == "normal"
        assert quiet["mind"]["goal"]["domain"] != "files"

        runtime = data / "cognition-v5" / "runtime.json"
        runtime.parent.mkdir(exist_ok=True)
        observer = dict(version=5, turns=0, episodes=[], totals={}, affect={"KHAWATIR": 1.0},
                        drives=dict(CONTINUITY=0.30, AMBITION=0.45, APPETITION=0.4, EPISTEMIC=0.4),
                        last_ms=int(time.time()*1000))
        runtime.write_text(json.dumps(observer))
        alert = cycle("periksa file private-prompt")
        assert alert["mind"]["self_model"] == quiet["mind"]["self_model"]
        assert alert["mind"]["strategy"] == "verify_first"
        assert alert["attention"]["policy"]["priority"][0] == "workspace_read"
        assert alert["attention"]["focus_id"] == "predict-files"
        assert cycle("hitung angka")["mind"]["imagination"] == {}
        observer["last_ms"] -= 600_000
        runtime.write_text(json.dumps(observer))
        assert cycle()["mind"]["imagination"]["files"]["strategy"] == "normal"
        isolated = cycle(workspace=other)
        assert isolated["mind"]["subject"] != subject
        assert not isolated["mind"]["memory"]
        assert db.execute("SELECT count(*) FROM reflections").fetchone() == (6,)
        assert db.execute("SELECT count(*) FROM receipts").fetchone() == (0,)
        assert not list(owner.iterdir())
    finally:
        db.close()
    print("PASS restart, selective focus, goal adaptation, affect intervention and decay, isolation, no effects")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory() as directory:
        evaluate(Path(sys.argv[1]).resolve(strict=True), Path(directory))
