"""Compare matched predictions with and without training. No answer grids in requests."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import subprocess
import tempfile
from check_grid_memory import run


def personal(exe):
    # One deliberately ambiguous demo, two incompatible possible explanations.
    # Confirm reflection on rectangular 3x4 queries, evaluate distinct 4x5 ones.
    def query(n, width, height):
        g = [[(n >> (width*y+x)) & 1 for x in range(width)] for y in range(height)]
        return dict(train=[dict(input=[[1,0],[0,1]], output=[[0,1],[1,0]])], input=g)
    def flip(t):
        return [r[::-1] for r in t['input']]
    train = [query(n,4,3) for n in range(1,13)]
    test = [query(n,5,4) for n in range(17,57)]
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        work = root/'a'
        work.mkdir()
        before = run(exe, root, work, test)
        answers = run(exe,root,work,train)
        feedback = []
        for item, doc in zip(train, answers, strict=True):
            choice = next(i for i,c in enumerate(doc['candidates'],1) if c['grid']==flip(item))
            feedback.append(dict(ticket=doc['ticket'],rank=choice))
        assert all(x['status']=='accepted' for x in run(exe,root,work,feedback))
        after = run(exe,root,work,test)
        assert all(x["status"] != "recalled" for x in after)
        def results(docs):
            grids = [d["candidates"][0]["grid"] for d in docs]
            return dict(reflection=sum(g==flip(t) for g,t in zip(grids,test)),
                        inverse_palette=sum(g==[[1-x for x in row] for row in t["input"]] for g,t in zip(grids,test)))
        return dict(train=len(train), new=len(test), before=results(before), after=results(after),
                    reordered=sum("preference" in v for v in after))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("exe",type=Path)
    p.add_argument("data",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    exe=args.exe.resolve(strict=True)
    paths=sorted((args.data/"evaluation").glob("*.json")) or sorted(args.data.glob("evaluation-*.json"))
    records=[]
    for path in paths:
        task=json.loads(path.read_text())
        for i,item in enumerate(task['test']):
            records.append((path.stem.removeprefix("evaluation-"),i,
                            dict(train=task["train"],input=item["input"]),item["output"]))
    if len(records)!=419 or len(paths)!=400:
        raise ValueError("Need ARC-AGI-1 evaluation split")
    payload="".join(json.dumps(r[2])+"\n" for r in records).encode()
    stats={"sha256":hashlib.sha256(exe.read_bytes()).hexdigest(),"personal":personal(exe)}
    print(stats,flush=True)
    tables={}
    args.out.mkdir(parents=True,exist_ok=True)
    for mode in ["previous","unranked","composed"]:
        with tempfile.TemporaryDirectory() as folder:
            env={k:v for k,v in os.environ.items() if not k.startswith("DAMAR_")}
            env.update(DAMAR_WORKSPACE=folder,DAMAR_RUST_DATA_DIR=folder)
            proc=subprocess.run([exe,"continual","induce",mode],input=payload,capture_output=True,
                                check=True,cwd=folder,env=env,timeout=600)
        docs={}
        for (key,i,_,truth),line in zip(records,proc.stdout.splitlines(),strict=True):
            d=json.loads(line)
            assert d["status"] not in ("recalled","invalid") and 1<=len(d["candidates"])<=3
            rank=next((k for k,c in enumerate(d["candidates"],1) if c["grid"]==truth),None)
            docs.setdefault(key,[]).append(dict(index=i,rank=rank,**d))
        tables[mode]=docs
        stats[mode]=dict(first=sum(d[0]["rank"]==1 for d in docs.values()),
                         top3=sum(bool(d[0]["rank"]) for d in docs.values()),
                         strict1=sum(all(c["rank"]==1 for c in d) for d in docs.values()),
                         strict3=sum(all(c["rank"] for c in d) for d in docs.values()),
                         inputs=sum(bool(c["rank"]) for d in docs.values() for c in d))
        print(mode,stats[mode],flush=True)
    for mode in ["previous","unranked"]:
        for attempts in [1,3]:
            hits=lambda m:{k for k,v in tables[m].items() if (v[0]["rank"] or 4)<=attempts}
            a,b=hits(mode),hits("composed")
            stats[mode+"_to_composed_"+str(attempts)]=dict(gains=sorted(b-a),losses=sorted(a-b))
            print(mode,attempts,'gains',len(b-a),'losses',len(a-b))
    for name,data in [('scores',stats),('semua-input',tables['composed']),('prediksi',{k:v[0] for k,v in tables['composed'].items()})]:
        with (args.out/(name+'.json')).open('x',encoding='utf8') as f:
            json.dump(data,f,indent=2 if name=='scores' else None)


if __name__=="__main__":
    if not __debug__:
        raise RuntimeError('Assertions required')
    main()
