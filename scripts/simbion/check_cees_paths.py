"""Synthetic interventions for three-step plans and contradictory feedback."""
from pathlib import Path
import json
import sqlite3
import sys
import tempfile
import time
from check_grid_memory import run
from check_release import invoke


def check_world(exe, root):
    work=root/"world"
    work.mkdir()
    data=root/"profile"
    def state():
        return invoke(exe,work,data,"mind","periksa files media captions")
    initial=state()
    assert not initial["mind"]["sequence_goals"]
    db=sqlite3.connect(next((data/"continual-v1").glob("*.sqlite")))
    try:
        now=int(time.time()*1000)-100
        def insert(t, mid, last):
            ids=[f"example-{t}-{i}" for i in range(3)]
            for i,(domain,outcome) in enumerate(zip(["files","media","captions"],["pass",mid,last])):
                db.execute("INSERT INTO reflections VALUES(?,?,?,?,?,NULL)",
                           (ids[i],domain,now+t,outcome,"control"))
            for a,b in zip(ids,ids[1:]):
                db.execute("INSERT INTO transitions VALUES(?,?)",(a,b))
            db.commit()
        for i in range(3):
            insert(i,"fail","pass")
        for i in range(3,6):
            insert(i,"pass","unknown")
        intervention=state()
        goal=intervention["mind"]["sequence_goals"][0]
        assert goal["risk"]==[0.8,0.2,None] and not goal["dispatch"]
        assert goal["adaptive_risk"][0]>0.5>goal["adaptive_risk"][1]
        assert goal["adaptive_risk"][2] is None and goal["adaptive_brier"] is None
        simulations=intervention["attention"]["selection"]["sequence_interventions"]
        assert simulations["no_sequence"]["probe"]!="subtitle_verify"
        assert all(s["simulation"] for s in simulations.values())
        assert goal["objective"]=="resolve_uncertainty"
        assert intervention["attention"]["selection"]["reason"]=="SEQUENCE_GAP"
        assert intervention["mind"]["strategy"]=="verify_first"
        assert intervention["attention"]["selection"]["without_focus"]["simulation"]
        for i in range(6,9):
            insert(i,"pass","pass")
        recovery=state()
        assert not recovery["mind"]["sequence_goals"]
        assert recovery["learning"]["trajectories"][0]["scored"]==3
        trajectory=recovery["learning"]["trajectories"][0]
        assert trajectory["baseline_brier"]==0.25
        assert trajectory["adaptive_brier"]<trajectory["past_only_brier"]
        assert initial["mind"]["subject"]==recovery["mind"]["subject"]
        assert db.execute("SELECT COUNT(*) FROM receipts").fetchone()[0]==0
        assert not list(work.iterdir())
        return dict(after_gap=goal,after_recovery=recovery["learning"]["trajectories"][0],
                    focus=intervention["attention"]["selection"])
    finally:
        db.close()


def check_feedback(exe,root):
    work=root/"transfer"
    work.mkdir()
    def query(n,cols):
        g=[[(n>>(cols*y+x))&1 for x in range(cols)] for y in range(4)]
        return dict(train=[dict(input=[[1,0],[0,1]],output=[[0,1],[1,0]])],input=g)
    def answer(t,flip):
        if flip:
            return [r[::-1] for r in t["input"]]
        return [[1-c for c in r] for r in t["input"]]
    def teach(nums,flip):
        tasks=[query(k,3) for k in nums]
        choices=run(exe,root,work,tasks)
        ack=[]
        for t,d in zip(tasks,choices):
            rank=next(i for i,v in enumerate(d["candidates"],1) if v["grid"]==answer(t,flip))
            ack.append(dict(ticket=d["ticket"],rank=rank))
        assert all(x["status"]=="accepted" for x in run(exe,root,work,ack))
    def test(start,flip):
        tasks=[query(k,5) for k in range(start,start+40)]
        results=run(exe,root,work,tasks)
        assert all(x["status"]!="recalled" for x in results)
        return dict(correct=sum(x["candidates"][0]["grid"]==answer(t,flip)
                               for t,x in zip(tasks,results)),
                    shifted=sum(bool(x.get("shift_detected")) for x in results),
                    paused=sum(bool(x.get("preference_warning")) for x in results))
    teach(range(1,13),True)
    stable=test(20,True)
    before=test(60,False)
    teach([13],False)
    mixed=test(100,False)
    teach([14,15],False)
    after=test(140,False)
    assert stable["correct"]==40 and before["correct"]==0
    assert mixed["paused"]==40 and after["shifted"]==40 and after["correct"]==40
    return dict(reflection=stable,before_feedback=before,one_correction=mixed,
                three_corrections=after)


if __name__=="__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory() as folder:
        exe=Path(sys.argv[1]).resolve(strict=True)
        print(json.dumps(dict(scope="synthetic_only",world=check_world(exe,Path(folder)),
                              feedback=check_feedback(exe,Path(folder))),indent=2))
