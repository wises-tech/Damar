"""Exploratory paired E7-12 comparison. This tool cannot assign a CEES grade."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import statistics
import subprocess
import tempfile

from perception_pilot import load_session, scores, trials, VERSION

mean = statistics.mean


def blind(exe, images):
    with tempfile.TemporaryDirectory() as tmp:
        env = {k:v for k,v in os.environ.items() if not k.startswith("DAMAR_")}
        env.update(DAMAR_RUST_DATA_DIR=tmp, DAMAR_WORKSPACE=tmp)
        data = "".join(json.dumps({"pixels":list(x)}, separators=(",",":"))+"\n" for x in images)
        proc = subprocess.run([exe,"continual","visual-probe"],input=data.encode(),
                              check=True,capture_output=True,cwd=tmp,env=env,timeout=90)
        replies = [json.loads(x) for x in proc.stdout.splitlines()]
        if len(replies)!=len(images) or any(x.get("scope")!="visual_detector_only" for x in replies):
            raise ValueError("Incomplete visual probe")
        return replies


def metrics(pair):
    # Clarity concerns visible lines. Blank trials are scored separately.
    a,b = map(scores,pair)
    rows = pair[0]+pair[1]
    visible = [r for r in rows if r["target"]!="kosong"]
    clarity = mean((r["clarity"]-1)/3 for r in visible)
    accuracy = mean(r["target"]==r["choice"] for r in visible)
    return dict(accuracy=mean([a["accuracy"],b["accuracy"]]),
                false_positive=mean([a["false_positive"],b["false_positive"]]),
                calibration=mean([a["brier"],b["brier"]]),
                session_drift=abs(b["accuracy"]-a["accuracy"]),
                clarity_minus_accuracy=clarity-accuracy,
                second_session=b["accuracy"])


def compare(pairs):
    # Resample pairs, never treat individual responses as independent people.
    rng = random.Random(912)
    result = {}
    for name in pairs[0][0]:
        people = [x[name] for x,y in pairs]
        models = [y[name] for x,y in pairs]
        diff = [m-h for m,h in zip(models,people)]
        ci = None
        if len(diff)>1:
            samples = sorted(sum(rng.choices(diff,k=len(diff)))/len(diff) for _ in range(10000))
            ci = [samples[249],samples[9749]]
        result[name] = dict(human=mean(people),detector=mean(models),
                            paired_difference=mean(diff),bootstrap95=ci)
    return result


def paired(exe, folder):
    files=sorted(folder.glob("*-1.json"))
    if not files:
        raise ValueError("No human pilot. No comparison performed.")
    loaded=[]
    expected=hashlib.sha256(Path(__file__).with_name("perception_pilot.py").read_bytes()).hexdigest()
    for p in files:
        code=p.name[:-7]
        pair=[]
        for n in (1,2):
            data,_=load_session(folder/f"{code}-{n}.json")
            if (data["code"]!=code or data["session"]!=n or data["script"]!=expected
                or data["version"]!=VERSION):
                raise ValueError("Mismatched sessions or generator")
            pair.append(data)
        if pair[0]["utc"]>=pair[1]["utc"]:
            raise ValueError("Sessions out of order")
        loaded.append(pair)
    results=[]
    for pair in loaded:
        detector=[]
        for human in pair:
            pixels=[image for _,_,image in trials(human["code"],human["session"])]
            answers=blind(exe,pixels)
            detector.append([dict(target=r["target"],**answer)
                             for r,answer in zip(human["rows"],answers,strict=True)])
        results.append((metrics([s["rows"] for s in pair]),metrics(detector)))
    return dict(scope="exploratory_matched_stimuli",pairs=len(results),
                measures=compare(results),grade=None,subjective_experience=None)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("exe",type=Path)
    p.add_argument("--paired-human-data",type=Path)
    args=p.parse_args()
    exe=args.exe.resolve(strict=True)
    if args.paired_human_data:
        result=paired(exe,args.paired_human_data)
    else:
        # Deterministic controls only. Never generate substitute human responses.
        images=[]
        for slope in (-0.5,0.5,0):
            image=bytearray([100]*14400)
            if slope:
                for y in range(22,98):
                    x=int(60+slope*(y-60))
                    image[y*120+x-1:y*120+x+2]=bytes([220]*3)
            images.append(image)
        answers=blind(exe,images)
        if [a["choice"] for a in answers]!=["kanan","kiri","kosong"]:
            raise RuntimeError("Control mismatch")
        result=dict(scope="software_controls_only",controls=answers,human_pairs=0,grade=None)
    result["build"]=hashlib.sha256(exe.read_bytes()).hexdigest()
    print(json.dumps(result,indent=2))


if __name__=="__main__":
    main()
