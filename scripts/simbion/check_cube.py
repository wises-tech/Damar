"""Synthetic wireframes only. No human labels, no CEES grading."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def frame(x, y, size, offset, front, connected=True):
    pixels = [0]*14400
    def draw(a,b,v):
        pixels[120*b+a] = max(v,pixels[120*b+a])
    for i in range(2):
        a,b=x+i*offset,y-i*offset
        value=180 if front is None else 240 if i==front else 100
        for j in range(size+1):
            for k in [0,size]:
                draw(a+j,b+k,value)
                draw(a+k,b+j,value)
    if connected:
        for j in range(1,offset):
            for u in [0,size]:
                for v in [0,size]:
                    draw(x+j+u,y-j+v,140)
    return dict(pixels=pixels)


def main(exe):
    cases=[]
    for size in [25,36,49,64]:
        for delta in [7,12,19]:
            for i in [0,1,None]:
                cases.append((frame(10,29,size,delta,i),i,delta))
    controls=[dict(pixels=[0]*14400),frame(10,29,36,12,0,False),
              dict(frame(10,29,36,12,0),prompt="kanan")]
    rows=[c[0] for c in cases]+controls
    with tempfile.TemporaryDirectory() as temp:
        env={k:v for k,v in os.environ.items() if not k.startswith("DAMAR_")}
        env.update(DAMAR_WORKSPACE=temp,DAMAR_RUST_DATA_DIR=temp)
        ret=subprocess.run([exe,"continual","cube-probe"],cwd=temp,env=env,
                input="".join(json.dumps(v)+"\n" for v in rows).encode(),
                capture_output=True,check=True,timeout=45)
    replies=list(map(json.loads,ret.stdout.splitlines()))
    assert len(replies)==len(rows)
    for (sample,i,delta),d in zip(cases,replies):
        assert d["report"]["checkpoint"]==d["mark"]["checkpoint"]
        assert d["report"]["face"]==({0:"kiri",1:"kanan",None:None}[i])
        assert d["mark"]["front_top_left"]==(None if i is None else [10+i*delta,29-i*delta])
        assert d["dispatch"] is False
    assert all(d["status"]=="invalid" for d in replies[len(cases):])
    print(json.dumps(dict(cued=24,ambiguous=12,rejected=3,scope="synthetic_only")))


if __name__=="__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    main(Path(sys.argv[1]).resolve(strict=True))
