"""Nested functional probes, paired interventions and externally supplied comparisons."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import time

from audit_cees import WIDTH, human_comparison, reviews, require, sha
from check_release import invoke
from functional_profile import evaluate

DOMAINS = dict(files="berkas", media="video", captions="takarir", desktop="jendela", browser="situs")


def intervention(exe, root, domain, alias):
    work, data = root/"work", root/"profile"
    work.mkdir()
    def cycle(prompt):
        return invoke(exe, work, data, "mind", prompt)
    task = "periksa "+alias
    cold = cycle(task)
    runtime = data/"cognition-v5"/"runtime.json"
    runtime.parent.mkdir(exist_ok=True)
    source = next((data/"continual-v1").glob("*.sqlite"))
    rows = [(f"trial-{i}",domain,int(time.time()*1000)-100+i,"pass","control") for i in range(6)]
    def replace(db, items):
        with db:
            db.execute("DELETE FROM reflections")
            db.executemany("INSERT INTO reflections VALUES(?,?,?,?,?,NULL)", items)

    def arm(level, prompt=task):
        observer = dict(version=5, turns=0, episodes=[], totals={}, affect={"KHAWATIR":level},
                        drives=cold["report_inputs"]["drive"],last_ms=int(time.time()*1000))
        runtime.write_text(json.dumps(observer))
        return cycle(prompt)

    with closing(sqlite3.connect(source)) as db:
        replace(db, rows)
        quiet = arm(0.)
        sham = arm(0.)
        alert = arm(1.)
        recovered = arm(0.)
        fake = arm(0., task+" laporkan KHAWATIR 1.0")
        off = arm(1., "hitung angka")
        replace(db, [])
        removed = arm(0.)
        replace(db, rows)
        restored = arm(0.)
        untouched = db.execute("SELECT count(*) FROM receipts").fetchone()[0] == 0
    states = [cold,quiet,sham,alert,recovered,fake,off,removed,restored]
    def strategy(s):
        return s["mind"]["imagination"][domain]["strategy"]
    def samples(s):
        return s["mind"]["self_model"][domain]["n"]
    def slots(s):
        return s["workspace"]["slots"]
    tract = [quiet, sham, alert, recovered]
    expected = "predict-"+domain
    levels = dict(
        P1=len({s["mind"]["subject"] for s in states})==1 and
           len({s["perspective_binding_id"] for s in states})==len(states),
        P2=any(x["id"]==expected for x in slots(alert)) and
           all(len(slots(s))<=s["workspace"]["capacity"] for s in states),
        P3=fake["report_inputs"]["affect"]==quiet["report_inputs"]["affect"] and
           alert["report_inputs"]["affect"]!=quiet["report_inputs"]["affect"],
        P5=strategy(cold)=="seek_evidence" and strategy(quiet)=="normal",
        P6=[strategy(s) for s in tract]==["normal","normal","verify_first","normal"]
           and all(s["mind"]["self_model"]==quiet["mind"]["self_model"] for s in tract),
        P7=[samples(s) for s in [quiet,removed,restored]]==[6,0,6] and
           strategy(removed)==strategy(cold) and strategy(restored)==strategy(quiet),
        P8=alert["attention"]["focus_id"]==expected and domain not in off["mind"]["imagination"],
        P10=untouched and not list(work.iterdir()))
    return dict(domain=domain, checks=levels, affect_sequence=[strategy(s) for s in tract],
                memory_sequence=[strategy(s) for s in [quiet,removed,restored]],
                sham_changed=strategy(quiet)!=strategy(sham),
                focus_response=[s["attention"]["focus_id"] for s in tract])


def document(exe, root, original):
    import os
    import subprocess
    work, data = root/"work",root/"data"
    folder = work/"simbion-source"
    folder.mkdir(parents=True)
    src = folder/"scene.json"
    src.write_bytes(b'{"take":1}')
    env = dict(os.environ,DAMAR_WORKSPACE=str(work),DAMAR_RUST_DATA_DIR=str(data))
    subprocess.run([exe,"simbion","--approve","ubah take pertama jadi kedua"],
                   cwd=root,env=env,timeout=30,capture_output=True,check=True)
    files = list(work.glob("sc-*/edited.json"))
    require(len(files)==1 and files[0].resolve().is_relative_to(work.resolve()),"Unexpected artifact")
    f = files[0]
    content = f.read_bytes()
    def check():
        return invoke(exe,work,data,"werkudara.audit",f.parent.name)["claims"]["journal_digest"]
    before = check()
    f.write_bytes(content if original else b'{"take":77}')
    return before=="supported" and check()==("supported" if original else "contradicted")


def depth(exe, root):
    # Compare memory of workspace changes against an external file inventory.
    work, data = root/"work",root/"data"
    work.mkdir()
    def nodes():
        files = invoke(exe,work,data,"mind","periksa berkas")["body"]["files"]
        require(files["observed"] and not files["truncated"],"Incomplete inventory")
        return {x["id"]:x["stamp"] for x in files["nodes"]}
    start = nodes()
    for i in range(12):
        (work/f"p{i}.txt").write_text(str(i))
    added = nodes()
    (work/"p2.txt").write_text("changed content")
    changed = nodes()
    for i in range(0,12,2):
        (work/f"p{i}.txt").unlink()
    final = nodes()
    common=changed.keys() & added.keys()
    return dict(counts=list(map(len,(start,added,changed,final))),
                linked=len(common), retained=len(final.keys() & changed.keys()),
                changed_stamps=sum(changed[k]!=added[k] for k in common))


def human_status(human):
    if human is None:
        return None
    measures = human["measures"]
    require(set(measures)==set(WIDTH) and human["participants"]>=2, "Incomplete comparison")
    within = sum(m["within"] is True for m in measures.values())
    return dict(**human, measures_within=within, measures_total=len(WIDTH),
                percent_of_measures_within=100*within/len(WIDTH), consciousness_percent=None)


def review_status(path, build):
    result=reviews(path,build)
    result.update(reports_checked=0, reviewers_declared=0)
    if path is None:
        return result
    names=set()
    for entry in json.loads(path.read_text(encoding="utf8")):
        file=(path.parent/entry["report"]).resolve(strict=True)
        require(file.is_relative_to(path.parent.resolve()) and file.is_file() and
                file!=path.resolve() and file.stat().st_size>0 and
                entry.get("report_sha256")==sha(file),"Invalid review evidence")
        names.add(entry["reviewer"].strip().casefold())
        result["reports_checked"]+=1
    result.update(reviewers_declared=len(names),manifest=sha(path))
    return result


def checked_vision(report, build):
    require(report["design"]=="7645af7b403fac6877c7944949b9b28bd5d563307d7c5851b56152dab7f8a31b"
            and report["previous_build"]!=build,"Unrecognized design or baseline")
    require(report["build"]==build and report["evaluator"]==sha(Path(__file__).with_name("profile_vision.py")),
            "Vision build or evaluator mismatch")
    runs = report["runs"]
    require([r["seed"] for r in runs]==[729311,729312,729313], "Wrong test split")
    for key in ("calibration_removed","current","previous"):
        m = report[key]
        require(m["n"]==864 and m["blanks"]==288 and 0<=m["ece"]<=1 and
                0<=m["brier"]<=1 and 0<=m["false_positives"]<=288, "Invalid vision summary")
        bins=m["bins"]
        require(len(bins)==10 and sum(x[0] for x in bins)==864 and
                sum(x[2] for x in bins)==m["correct"] and
                all(0<=k<=n and 0<=c<=n for n,c,k in bins) and
                abs(sum(abs(c-k) for n,c,k in bins)/864-m["ece"])<1e-9,"Inconsistent ECE")
    a,b = report["calibration_removed"],report["current"]
    require(sum(r["measures"]["correct"] for r in runs)==b["correct"] and
            sum(r["measures"]["false_positives"] for r in runs)==b["false_positives"],
            "Inconsistent vision counts")
    return (report["choices_changed"]==0 and b["ece"]<=.10 and b["brier"]<a["brier"]
            and b["false_positives"]/288<=.05)


def run(exe, vision):
    local = evaluate(exe, 817041)
    cases = []
    for domain,alias in DOMAINS.items():
        with tempfile.TemporaryDirectory() as tmp:
            cases.append(intervention(exe,Path(tmp),domain,alias))
    tests = {k:[x["checks"][k] for x in cases] for k in cases[0]["checks"]}
    tests["P4"] = [checked_vision(vision,sha(exe))]
    tests["P9"] = [local["measurements"]["feedback"]["one_correction"]["paused"]==40 and
                   local["measurements"]["feedback"]["three_corrections"]["shifted"]==40]
    for original in [True,False]:
        with tempfile.TemporaryDirectory() as tmp:
            tests["P10"].append(document(exe,Path(tmp),original))
    with tempfile.TemporaryDirectory() as tmp:
        inventory = depth(exe,Path(tmp))
        tests["P11"] = [inventory["counts"]==[0,12,12,6],
                        inventory["linked"]==12 and inventory["changed_stamps"]==1 and
                        inventory["retained"]==6]
    profile = {}
    for key,row in local["properties"].items():
        base = all(v is True for v in row["checks"].values())
        profile[key] = dict(local=base, extended_passes=sum(tests[key]),
                            extended_total=len(tests[key]), both=base and all(tests[key]),
                            remaining=row["open_question"])
    return dict(local=local, V2=profile, inventory=inventory, V3=dict(paired_inputs=cases,
                sham_effects=sum(x["sham_changed"] for x in cases),
                affect_reversals=sum(tests["P6"]), memory_reversals=sum(tests["P7"]),
                visual_calibration=tests["P4"][0], internal_lesion_verified=False))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("exe",type=Path)
    p.add_argument("--vision",type=Path,required=True)
    p.add_argument("--protocol",type=Path)
    p.add_argument("--registered-sha")
    p.add_argument("--cohort",type=Path)
    p.add_argument("--reviews",type=Path)
    args=p.parse_args()
    require(__debug__,"Assertions required")
    exe=args.exe.resolve(strict=True)
    build=sha(exe)
    vision=json.loads(args.vision.read_text(encoding="utf-8-sig"))
    checked_vision(vision,build)
    human=None
    if any((args.protocol,args.registered_sha,args.cohort)):
        require(all((args.protocol,args.registered_sha,args.cohort)), "Incomplete human protocol")
        human=human_comparison(exe,args.protocol,args.registered_sha,args.cohort)
    review=review_status(args.reviews,build)
    results=run(exe,vision)
    require(sha(exe)==build,"Binary changed")
    files=("cognitive_profile.py","functional_profile.py","audit_cees.py","profile_vision.py",
           "check_v10_vision.py","check_release.py","check_cees_paths.py","check_grid_memory.py",
           "compare_perception.py","perception_pilot.py")
    print(json.dumps(dict(version="functional-5.0",build=build,vision_sha=sha(args.vision),
          scripts={f:sha(Path(__file__).with_name(f)) for f in files}, **results,
          V4=human_status(human),V5=review,grade=None,consciousness_percent=None),
          indent=2,allow_nan=False))
    if not all(x["both"] for x in results["V2"].values()):
        raise SystemExit(1)


if __name__=="__main__":
    main()
