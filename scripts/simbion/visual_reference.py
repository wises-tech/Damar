"""Internal single-slope reference for the blind peer protocol. No seed or labels."""
import base64
import hashlib
import json
import math
from pathlib import Path
import sys


def answer(image):
    if len(image) != 14400:
        raise ValueError("Expected 120x120 image")
    mean = sum(image)/len(image)
    sd = max(1., math.sqrt(sum((x-mean)**2 for x in image)/len(image)))
    peaks=[]
    for sign in (-1,1):
        best=0.
        for cx in range(24,96):
            total=0
            for y in range(36,84):
                i=120*y+round(cx-sign*.42*(y-60))
                total+=image[i-1]+image[i]+image[i+1]
            best=max(best,(total-144*mean)/(12*sd))
        peaks.append(best)
    high=max(peaks)
    choice="kosong" if high<4 else ("kiri" if peaks[0]>peaks[1] else "kanan")
    return choice, 75 if abs(high-4)<1 else 100


def main(path):
    rows=[]
    for line in path.read_bytes().splitlines():
        x=json.loads(line)
        image=base64.b64decode(x["gray120"],validate=True)
        if set(x)!={"id","gray120"} or hashlib.sha256(image).hexdigest()!=x["id"]:
            raise ValueError("Unexpected challenge")
        choice,confidence=answer(image)
        rows.append(dict(id=x["id"],choice=choice,confidence=confidence))
    print(json.dumps(dict(challenge=hashlib.sha256(path.read_bytes()).hexdigest(),
          architecture="internal fixed slope template",build=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
          responses=rows)))


if __name__=="__main__":
    main(Path(sys.argv[1]))
