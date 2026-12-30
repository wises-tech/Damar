"""External scorer never opens the player's control channel while a game is running."""
from pathlib import Path
import csv
import json
import math
import sys

def percentile(xs, p):
    return sorted(xs)[max(0, math.ceil(len(xs)*p)-1)] if xs else None

def score(folder):
    truth = json.loads((folder/"truth.json").read_text())
    with (folder/"controller.csv").open() as f:
        trace = [{k:int(v) for k,v in row.items()} for row in csv.DictReader(f)]
    events = truth["events"]
    if len(events)!=truth["beats"] or truth["unanswered"] or len(events)!=len(trace):
        raise RuntimeError("unmatched input or missed beat")
    latencies = [a-t for t,a,*_ in events[8:]]
    decisions = [o["decision_us"]-o["rx_us"] for o in trace[8:]]
    # Compare one-step predictions in local game time, apart from actual reactive taps.
    # The blind fixed baseline starts after the same 8 calibration beats.
    anchor = events[7][0]
    fixed, adaptive = [], []
    for i in range(8,len(events)):
        t = events[i][0]
        prior = trace[i-1]
        interval = prior["next_prediction_us"] - prior["rx_us"]
        fixed.append(abs(t - (anchor+(i-7)*500000)))
        adaptive.append(abs(t - (events[i-1][0]+interval)))
    def acc(xs):
        return round(100*sum(abs(x)<=20000 for x in xs)/len(xs),3)
    return dict(profile=folder.name, beats=len(events), targets=len(latencies), game_us=truth["duration_us"],
                score=truth["score"], hits_pct=acc(latencies), predict_adaptive_pct=acc(adaptive),
                predict_fixed_pct=acc(fixed), applied_p95_us=percentile(latencies,.95),
                applied_p99_us=percentile(latencies,.99), applied_max_us=max(latencies),
                decision_p95_us=percentile(decisions,.95), missed=sum(abs(x)>20000 for x in latencies))

if __name__=="__main__":
    print(json.dumps([score(p.parent) for p in sorted(Path(sys.argv[1]).glob("*/truth.json"))],indent=2))
