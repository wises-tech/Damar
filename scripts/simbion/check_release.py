"""Exercise the installed CLI and its child reader against a temporary journal."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time


def invoke(exe, workspace, data, *args, ok=True):
    env = dict(os.environ, DAMAR_WORKSPACE=str(workspace), DAMAR_RUST_DATA_DIR=str(data))
    p = subprocess.run([exe, "continual", *args], env=env, cwd=workspace,
                       capture_output=True, timeout=25,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if (p.returncode == 0) != ok:
        raise RuntimeError(args, p.returncode, p.stdout, p.stderr)
    return json.loads(p.stdout) if ok else p.stdout


def migrations(exe, root):
    src = Path(__file__).resolve().parents[2] / "rust/crates/damar-core/src/continual"
    for schema in (1, 2, 3, 5, "conflict"):
        workspace = root / str(schema)
        data = workspace / "data"
        scope = hashlib.sha256(str(workspace).encode()).hexdigest()
        file = data / "continual-v1" / (scope + ".sqlite")
        file.parent.mkdir(parents=True)
        db = sqlite3.connect(file)
        try:
            for i, name in enumerate(("schema", "forecast", "autonomy"), start=1):
                if schema == "conflict" or i <= schema:
                    db.executescript((src / (name + ".sql")).read_text(encoding="utf-8"))
            db.execute("INSERT INTO policy VALUES(?,?,?)", (scope, "baseline", 81))
            if schema == 5:
                db.execute("PRAGMA user_version=5")
            if schema == "conflict":
                db.execute("CREATE TABLE certificates (legacy TEXT)")
            db.commit()
        finally:
            db.close()
        expected = {5: 5, "conflict": 3}.get(schema, 4)
        invoke(exe, workspace, data, "status", ok=expected == 4)
        db = sqlite3.connect(file)
        try:
            assert db.execute("PRAGMA user_version").fetchone()[0] == expected
            assert db.execute("SELECT generation,next_version FROM policy").fetchone() == ("baseline", 81)
            if expected == 4:
                assert db.execute("SELECT count(*) FROM audit_chain").fetchone()[0] == 1
            else:
                assert not db.execute("SELECT name FROM sqlite_master WHERE name='audit_chain'").fetchall()
            assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        finally:
            db.close()
        print("PASS migration", schema, "=>", expected)


def smoke(exe, root):
    data, workspace = root / "data", root / "workspace"
    workspace.mkdir()
    env = dict(os.environ, DAMAR_WORKSPACE=str(workspace), DAMAR_RUST_DATA_DIR=str(data))

    def run(*args):
        return invoke(exe, workspace, data, *args)

    assert run("status")["always_on"]
    db = sqlite3.connect(next((data / "continual-v1").glob("*.sqlite")))
    try:
        scope, generation = db.execute("SELECT workspace,generation FROM policy").fetchone()
    finally:
        db.close()
    key = "sc-" + "a" * 64
    folder = workspace / key
    slot = data / "simbion-v1" / key
    folder.mkdir()
    slot.mkdir(parents=True)
    intent = dict(schema=1, id=key, session="boot", attempt="one", epoch=1,
                  at_ms=int(time.time()*1000),
                  target=dict(workspace=scope, app="subtitle", revision="r1"),
                  continual=dict(generation=generation, monotonic_ms=1))
    (slot / "intent.json").write_text(json.dumps(intent))
    pending = run("reconcile", key)
    assert pending["status"] == "unknown" and not pending["retry"]
    assert not list(folder.iterdir())
    (slot / "dispatched").touch()
    result = slot / "result.json"
    artifact = folder / "copy.srt"
    receipt = dict(schema=1, id=key, attempt="one", session="boot", revision="r1",
                   target="subtitle", verified=True, status="VERIFIED", monotonic_ms=99)

    def save():
        receipt["artifacts"] = {artifact.name: hashlib.sha256(artifact.read_bytes()).hexdigest()}
        result.write_text(json.dumps(receipt))

    def check(expected):
        report = run("werkudara.audit", key)
        assert report["claims"]["journal_digest"] == expected, report
        assert report["claims"]["numeric_accuracy"] == "insufficient"
        assert not report["promotion"]

    artifact.write_bytes(b"initial")
    for _ in range(3):
        pending = run("reconcile", key)
        assert pending["status"] == "unknown" and pending["review_required"] and not pending["retry"]
        assert list(folder.iterdir()) == [artifact] and artifact.read_bytes() == b"initial"
    other = root / "other"
    other.mkdir()
    assert invoke(exe, other, data, "status")["episodes"] == 0
    invoke(exe, other, data, "reconcile", key, ok=False)
    assert invoke(exe, other, data, "status")["episodes"] == 0
    save()
    assert run("reconcile", key)["status"] == "confirmed"
    check("supported")
    assert run("reconcile", key)["artifact_review"]["claims"]["journal_digest"] == "supported"
    artifact.write_bytes(b"changed")
    check("contradicted")
    assert run("status")["artifact_conflicts"] == 1
    save()
    check("conflict")
    assert run("reconcile", key)["status"] == "unknown"
    check("conflict")
    receipt["revision"] = "r2"
    save()
    check("conflict")
    result.unlink()
    check("insufficient")

    # Run the real fixed document adapter on a throwaway source.
    source = workspace / "simbion-source"
    source.mkdir()
    (source / "scene.json").write_bytes(b'{"take":1}')
    p = subprocess.run([exe, "simbion", "--approve", "ubah take pertama jadi kedua"],
                       env=env, cwd=root, timeout=25, capture_output=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    edited = list(workspace.glob("sc-*/edited.json"))
    assert p.returncode == 0 and len(edited) == 1, (p.stdout, p.stderr)
    doc = edited[0].parent.name
    assert run("reconcile", doc)["status"] == "confirmed"
    assert run("werkudara.audit", doc)["claims"]["numeric_accuracy"] == "supported"

    # A different journal records a valid digest for a wrong answer.
    key = "sc-" + "b" * 64
    slot = data / "simbion-v1" / key
    slot.mkdir()
    intent["id"] = receipt["id"] = key
    intent["target"]["app"] = receipt["target"] = "document"
    receipt["revision"] = "r1"
    (slot / "intent.json").write_text(json.dumps(intent))
    (slot / "dispatched").touch()
    result = slot / "result.json"
    artifact = workspace / key / "edited.json"
    artifact.parent.mkdir()
    artifact.write_bytes(b'{"take":99}')
    save()
    assert run("reconcile", key)["status"] == "confirmed"
    claims = run("werkudara.audit", key)["claims"]
    assert claims["journal_digest"] == "supported" and claims["numeric_accuracy"] == "contradicted"
    assert run("reconcile", key)["review_required"]
    assert run("status")["artifact_conflicts"] == 1
    chain = run("audit.verify")
    assert chain["valid"] and chain["seq"] >= 8, chain
    for skill in ("panel.reconcile_selection", "subtitle.uniform_shift"):
        info = run("release.inspect", skill)
        assert info["head"]["stage"] == "baseline" and info["checkpoint"] == chain
    print("PASS", chain)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory() as tmp:
        binary = Path(sys.argv[1]).resolve(strict=True)
        migrations(binary, Path(tmp))
        smoke(binary, Path(tmp))
