"""Exploratory diagnostics for unsolved tasks in a fixed reference build.

The evaluator uses only training demonstrations as held-out examples. Never
send test samples, IDs, ranks, or labels into the induction process.
"""
import argparse
import collections
import hashlib
import json
from pathlib import Path
from check_arc_intervention import run


def category(pair):
    x, y = pair["input"], pair["output"]
    a, b, h, w = len(x), len(x[0]), len(y), len(y[0])
    if (a,b) != (h,w):
        if h>a or w>b:
            return "expand"
        if any([r[j:j+w] for r in x[i:i+h]]==y for i in range(a-h+1) for j in range(b-w+1)):
            return "crop"
        return "shrink"
    if collections.Counter(sum(x,[]))==collections.Counter(sum(y,[])):
        return "move"
    changes={(v,c) for row,t in zip(x,y) for v,c in zip(row,t) if v!=c}
    if all(v==0 for v,c in changes):
        return "add_existing" if set(sum(y,[]))<=set(sum(x,[])) else "add"
    if all(c==0 for v,c in changes):
        return "delete"
    if all(v*c for v,c in changes):
        return "repaint"
    return "mutate"


def observations(data, baseline):
    prior=json.loads((baseline/"semua-input.json").read_text())
    files=sorted((data/"evaluation").glob("*.json")) or sorted(data.glob("evaluation-*.json"))
    if len(prior)!=400 or len(files)!=400:
        raise ValueError("Expected complete ARC-AGI-1 evaluation split")
    groups={}
    cases=[]
    for path in files:
        key=path.stem.removeprefix("evaluation-")
        if all(c["rank"] for c in prior[key]):
            continue
        train=[dict(input=t["input"],output=t["output"]) for t in json.loads(path.read_text())["train"]]
        groups[key]=collections.Counter(map(category,train)).most_common(1)[0][0]
        for i,example in enumerate(train):
            cases.append((key, dict(train=train[:i]+train[i+1:],input=example["input"]), example["output"]))
    score=json.loads((baseline/"scores.json").read_text())
    if len(groups)!=400-score["composed"]["strict3"] or not cases:
        raise ValueError("Reference predictions disagree with scores")
    if score["sha256"]!=hashlib.sha256((baseline/"damar.exe").read_bytes()).hexdigest():
        raise ValueError("Reference binary does not match recorded scores")
    return groups,cases


def evaluate(exe,groups,cases):
    totals=collections.defaultdict(list)
    results={}
    for start in range(0,len(cases),128):
        block=cases[start:start+128]
        payload=''.join(json.dumps(x,separators=(',',':'))+'\n' for _,x,_ in block).encode()
        if len(payload)>32*1024*1024:
            raise ValueError('batch too large')
        replies=run(exe,payload,"composed")
        for (key,_,truth),doc in zip(block,replies,strict=True):
            if doc["status"] in ("recalled","invalid") or not 1<=len(doc["candidates"])<=3:
                raise ValueError("Unexpected evaluation mode")
            rank=next((i for i,c in enumerate(doc["candidates"],1) if c["grid"]==truth),4)
            totals[key].append(rank)
    for name in sorted(set(groups.values())|{"all"}):
        selected=[v for k,v in totals.items() if groups[k]==name or name=="all"]
        results[name]=dict(tasks=len(selected),folds=sum(map(len,selected)),
            first=sum(v.count(1) for v in selected),top3=sum(sum(r<=3 for r in v) for v in selected),
            all_first=sum(max(v)==1 for v in selected),all_top3=sum(max(v)<=3 for v in selected))
    return dict(build=hashlib.sha256(exe.read_bytes()).hexdigest(),groups=results,
                scope="leave_one_demonstration_out_only")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("exe",type=Path)
    parser.add_argument("data",type=Path)
    parser.add_argument("baseline",type=Path)
    args=parser.parse_args()
    groups,cases=observations(args.data,args.baseline)
    result=evaluate(args.exe.resolve(strict=True),groups,cases)
    result["reference_sha256"]=json.loads((args.baseline/"scores.json").read_text())["sha256"]
    result["cohort_digest"]=hashlib.sha256(json.dumps(sorted(groups)).encode()).hexdigest()
    print(json.dumps(result,indent=2))
