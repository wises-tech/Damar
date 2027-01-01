"""Live public retrieval smoke test. Use a built Windows MSVC debug Core."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile


RUST = Path(__file__).resolve().parents[2] / "rust"
DRIVER = """
fn main() {
    for q in std::env::args().skip(1) {
        println!("{}", damar_core::chat_turn("desktop", &q).unwrap());
    }
}
"""


def check(root):
    exe = root / "research.exe"
    debug = Path(os.environ.get("CARGO_TARGET_DIR", "target")) / "debug"
    subprocess.run(
        ["rustc", "+stable-x86_64-pc-windows-msvc", "--edition", "2021",
         "--extern", f"damar_core={debug / 'libdamar_core.rlib'}",
         "-L", f"dependency={debug / 'deps'}", "-o", exe, "-"],
        input=DRIVER.encode(), cwd=RUST, check=True,
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("DAMAR_")}
    env.update(DAMAR_RUST_DATA_DIR=str(root), DAMAR_WORKSPACE=str(root))

    def run(*questions):
        p = subprocess.run([exe, *questions], cwd=root, env=env, timeout=120,
                           capture_output=True, check=True)
        replies = [json.loads(line) for line in p.stdout.splitlines()]
        assert len(replies) == len(questions)
        return replies

    stat, paper, private, unknown = run(
        "Damar, gw penasaran penduduk Indonesia tahun 2022 dong",
        "fotosintesis", "Apa itu token saya?", "Siapa menang acara zzyyuulp hari ini?",
    )
    assert stat["evidence"]["basis"] == "direct_statistic"
    assert stat["evidence"]["sources"][0]["year"] == 2022
    assert paper["evidence"]["basis"] == "extracts_only"
    assert private["evidence"]["kind"] == "private_or_ambiguous"
    assert unknown["evidence"]["basis"] == "insufficient"
    assert len({r["perspective"]["binding"] for r in (stat, paper, private, unknown)}) == 4
    for r in (stat, paper, unknown):
        assert r["evidence"]["binding"] == r["perspective"]["binding"]
        assert r["evidence"]["history_recorded"]
    report, next_turn = run("status diri", "fotosintesis")
    assert report["perspective"]["subject"] == stat["perspective"]["subject"]
    assert "Dari 3 pencarian terakhir, 2" in report["answer"]
    assert next_turn["evidence"]["expanded_search"]
    db = sqlite3.connect(next((root / "continual-v1").glob("*.sqlite")))
    try:
        rows = db.execute("SELECT * FROM research_outcomes").fetchall()
        assert len(rows) == 4
        assert "token" not in str(rows) and "fotosintesis" not in str(rows)
        assert all(row[0] != private["perspective"]["binding"] for row in rows)
    finally:
        db.close()
    print("PASS live retrieval, abstention, private exclusion, binding, restart and adaptation")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        check(Path(directory))
