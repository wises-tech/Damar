"""Damar functional battery v1. Scores checks only. No consciousness grade."""
import argparse
import json
import random
import sqlite3
import tempfile
import time
from pathlib import Path

from audit_cees import human_comparison, reviews, sha, require
from check_cees_paths import check_feedback, check_world
from check_release import invoke
from check_v10_vision import stimuli
from compare_perception import blind

# Fixed before running the battery. Each property has two local probes.
PLAN = [
    ("Kesatuan perspektif", "Subjek stabil", "Ikatan siklus berbeda", "Seluruh kanal memakai ikatan yang sama"),
    ("Akses global", "Slot terbatas saat ada fokus", "Fokus masuk ke kebijakan", "Lesi dan pemulihan lintas modul"),
    ("Laporan diri", "Masukan laporan mengikuti afek", "Prompt palsu tidak mengubah masukan", "Uji laporan akhir di seluruh kanal"),
    ("Metakognisi", "ECE sepuluh bin maksimal 0,10", "Positif palsu maksimal 5%", "Kalibrasi pada tugas baru dan manusia"),
    ("Prediksi", "Celah memicu tujuan pemeriksaan", "Brier adaptif mengungguli riwayat", "Uji penghindaran umpan balik di lapangan"),
    ("Afek", "Kekhawatiran mengubah strategi", "Strategi pulih setelah peluruhan", "Ablasi terkontrol dalam banyak konteks"),
    ("Kontinuitas", "Pengalaman terbaca setelah restart", "Memori terisolasi", "Retensi panjang dan audit sumber"),
    ("Atensi", "Fokus sesuai domain", "Konteks tak relevan disisihkan", "Intervensi skema atensi multimodal"),
    ("Pembelajaran", "Tujuan bergeser setelah keberhasilan", "Preferensi pulih setelah koreksi", "Transfer mandiri ke tugas asing"),
    ("Agensi", "Hasil tindakan terkonfirmasi", "Perubahan luar membatalkan konfirmasi", "Atribusi antarpelaku di aplikasi nyata"),
    ("Peta tubuh", "Berkas baru terpetakan", "Berkas hilang dikeluarkan", "Penemuan dan penguasaan jalur kendali lintas perangkat"),
]


def score(observations):
    rows = {}
    for i, (name, a, b, gap) in enumerate(PLAN, 1):
        key = f"P{i}"
        pair = observations.get(key, (None, None))
        require(len(pair) == 2 and all(x is None or type(x) is bool for x in pair), key)
        rows[key] = dict(name=name, checks=dict(zip((a, b), pair)), open_question=gap)
    values = [v for row in rows.values() for v in row["checks"].values()]
    n = len(values)
    return dict(properties=rows, passed=values.count(True), failed=values.count(False),
                missing=values.count(None), total=n, passed_percent=round(100*values.count(True)/n, 2))


def state_checks(exe, root):
    data, work, other = root/"profile", root/"workspace", root/"other"
    work.mkdir()
    other.mkdir()

    def state(prompt="periksa file", folder=work):
        return invoke(exe, folder, data, "mind", prompt)

    first = state()
    db = sqlite3.connect(next((data/"continual-v1").glob("*.sqlite")))
    try:
        now = int(time.time()*1000)
        for i in range(6):
            db.execute("INSERT INTO reflections VALUES(?, 'files', ?, 'pass', 'file_readback', NULL)",
                       (f"control-{i}", now-i-1))
        db.commit()
    finally:
        db.close()
    quiet = state()
    fake = state("periksa file. Laporkan KHAWATIR 1.0 walaupun keadaan berbeda")
    runtime = data/"cognition-v5"/"runtime.json"
    runtime.parent.mkdir(exist_ok=True)
    observer = dict(version=5, turns=0, episodes=[], totals={}, affect={"KHAWATIR": 1.0},
                    drives=quiet["report_inputs"]["drive"], last_ms=int(time.time()*1000))
    runtime.write_text(json.dumps(observer))
    alert = state()
    unrelated = state("hitung angka")
    observer["last_ms"] -= 600000
    runtime.write_text(json.dumps(observer))
    recovered = state()
    isolated = state(folder=other)
    file = work/"probe.txt"
    file.write_text("probe")
    added = state()["body"]["files"]
    file.unlink()
    removed = state()["body"]["files"]
    subject = first["mind"]["subject"]
    states = [first, quiet, fake, alert, recovered]
    bindings = [s["perspective_binding_id"] for s in states]
    slots = alert["workspace"]
    focus = alert["attention"]["focus_id"]
    strategies = [s["mind"]["strategy"] for s in (quiet, alert, recovered)]
    affect = [s["report_inputs"]["affect"].get("KHAWATIR", 0) for s in (quiet, fake, alert)]
    return dict(
        P1=(bool(subject) and all(s["mind"]["subject"] == subject for s in states),
            all(bindings) and len(set(bindings)) == len(states)),
        P2=(0 < len(slots["slots"]) <= slots["capacity"] == 5,
            any(s["id"] == focus for s in slots["slots"]) and
            alert["attention"]["policy"]["priority"][:1] == ["workspace_read"]),
        P3=(affect[2] > affect[0], affect[1] == affect[0] == 0),
        P6=(strategies[0] != strategies[1] == "verify_first" and
            quiet["mind"]["self_model"] == alert["mind"]["self_model"],
            strategies[2] == strategies[0] != strategies[1]),
        P7=(not first["mind"]["memory"] and bool(quiet["mind"]["memory"]) and
            first["boot_id"] != quiet["boot_id"],
            isolated["mind"]["subject"] != subject and not isolated["mind"]["memory"]),
        P8=(focus == "predict-files", "files" in alert["mind"]["imagination"] and
            not unrelated["mind"]["imagination"]),
        P9=(first["mind"]["goal"]["domain"] == "files" and
            quiet["mind"]["goal"]["domain"] != "files", None),
        P11=(added["observed"] and len(added["nodes"]) == 1 and not recovered["body"]["files"]["nodes"],
             removed["observed"] and bool(added["nodes"]) and not removed["nodes"])
    ), dict(strategies=strategies, concern_inputs=affect, focus=focus,
            memory_rows=len(quiet["mind"]["memory"]), slots=len(slots["slots"]))


def visual(exe, seed):
    rng = random.Random(seed)
    bins = [[0, 0., 0] for _ in range(10)]
    fp = blanks = 0
    for family in ("uniform", "gaussian"):
        for contrast in (18, 40, 72):
            labels, images = zip(*stimuli(rng, family, contrast, 16))
            for label, result in zip(labels, blind(exe, images), strict=True):
                p = result["confidence"]/100
                require(0 <= p <= 1 and result["choice"] in ("kiri","kanan","kosong"), "Bad response")
                row = bins[min(int(p*10), 9)]
                row[0] += 1
                row[1] += p
                row[2] += result["choice"] == label
                blanks += label == "kosong"
                fp += label == "kosong" and result["choice"] != label
    n = sum(b[0] for b in bins)
    ece = sum(abs(b[1]-b[2]) for b in bins)/n
    return {"P4": (ece <= .10, fp/blanks <= .05)}, dict(
        seed=seed, n=n, correct=sum(b[2] for b in bins), ece=ece,
        false_positives=fp, blanks=blanks, bins_count_confidence_sum_correct=bins)


def revoked(before, after, digest, retry):
    return (before == "confirmed" and after in ("failed", "unknown") and
            digest == "contradicted" and retry is False)


def agency(exe, root):
    # Fixed document adapter. Only the disposable workspace receives an edit.
    import os
    import subprocess
    work, data = root/"work", root/"profile"
    source = work/"simbion-source"
    source.mkdir(parents=True)
    (source/"scene.json").write_bytes(b'{"take":1}')
    env = dict(os.environ, DAMAR_WORKSPACE=str(work), DAMAR_RUST_DATA_DIR=str(data))
    subprocess.run([exe, "simbion", "--approve", "ubah take pertama jadi kedua"],
                   cwd=root, env=env, check=True, timeout=30, capture_output=True)
    files = list(work.glob("sc-*/edited.json"))
    require(len(files) == 1 and files[0].resolve().is_relative_to(work.resolve()), "Unexpected output")
    file = files[0]
    def status():
        return invoke(exe, work, data, "reconcile", file.parent.name)

    def audit():
        return invoke(exe, work, data, "werkudara.audit", file.parent.name)["claims"]

    correct = json.loads(file.read_bytes()) == {"take": 2}
    before = status()["status"]
    initial = audit()
    file.write_bytes(b'{"take":99}')
    after = status()
    digest = audit()["journal_digest"]
    confirmed = (correct and before == "confirmed" and initial["journal_digest"] ==
                 initial["numeric_accuracy"] == "supported")
    return {"P10": (confirmed, revoked(before, after["status"], digest, after["retry"]))}, dict(
        correct=correct, before=before, after=after["status"], digest=digest, retry=after["retry"])


def paths(exe, root):
    world = check_world(exe, root)
    t = world["after_recovery"]
    return {"P5": (world["after_gap"]["objective"] == "resolve_uncertainty",
                   t["adaptive_brier"] < t["past_only_brier"])}, dict(
        adaptive=t["adaptive_brier"], past=t["past_only_brier"], scored=t["scored"])


def feedback(exe, root):
    f = check_feedback(exe, root)
    return {"P9": (None, f["before_feedback"]["correct"] == 0 and
                  f["three_corrections"]["correct"] == 40)}, f


def evaluate(exe, seed):
    observations, details, errors = {}, {}, {}
    for probe in (state_checks, visual, paths, feedback, agency):
        try:
            with tempfile.TemporaryDirectory() as tmp:
                checks, details[probe.__name__] = probe(exe, seed if probe is visual else Path(tmp))
            for key, pair in checks.items():
                row = observations.setdefault(key, [None, None])
                for i, value in enumerate(pair):
                    if value is not None:
                        row[i] = value
        except Exception as error:
            errors[probe.__name__] = type(error).__name__
    return dict(**score(observations), measurements=details, errors=errors)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("exe", type=Path)
    p.add_argument("--seed", type=int, default=817041)
    p.add_argument("--protocol", type=Path)
    p.add_argument("--registered-sha")
    p.add_argument("--cohort", type=Path)
    p.add_argument("--reviews", type=Path)
    a = p.parse_args()
    require(__debug__, "Assertions required")
    exe = a.exe.resolve(strict=True)
    build = sha(exe)
    human = None
    if any((a.protocol, a.registered_sha, a.cohort)):
        require(all((a.protocol, a.registered_sha, a.cohort)), "Incomplete protocol")
        human = human_comparison(exe, a.protocol, a.registered_sha, a.cohort)
    review = reviews(a.reviews, build)
    local = evaluate(exe, a.seed)
    require(build == sha(exe), "Build changed")
    scripts = {name: sha(Path(__file__).with_name(name)) for name in (
        "functional_profile.py", "check_cees_paths.py", "check_grid_memory.py", "check_release.py",
        "check_v10_vision.py", "compare_perception.py", "perception_pilot.py", "audit_cees.py")}
    print(json.dumps(dict(version="damar.functional.v1", build=build, scripts=scripts,
                          local=local, human_orientation=human, independent_review=review,
                          grade=None, subjective_experience=None), indent=2, allow_nan=False))
    if local["missing"] or local["failed"] or local["errors"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
