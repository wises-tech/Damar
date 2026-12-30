"""BS-10 local runner. Select actual detections, produce a telemetry recap from
synthetic source media, then ask the compiled Damar binary to edit and verify.
The game ground truth and score are not inputs. Run in a NEW directory."""
import hashlib
import json
import math
import os
from pathlib import Path
from subprocess import run, PIPE
import struct
import sys
import wave

def check(ok, reason):
    if not ok:
        raise RuntimeError(reason)

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def ff(*args, capture=False):
    return run(["ffmpeg", "-nostdin", "-loglevel", "error", "-xerror", *map(str,args)],
               stdout=PIPE if capture else None, check=True).stdout

def choose(trace):
    first = trace[0][1]
    moments = []
    for mark in (10,30,50):
        candidates = []
        for prev, now in zip(trace,trace[1:]):
            n, rx, decision, sent, _ = now
            when = (rx-first)/1e6
            error = rx - (prev[4] or 0)
            if abs(when-mark)<=2 and n>8 and abs(error)<=20000 and 0<=sent-rx<=20000:
                candidates.append((abs(when-mark),n,when,error))
        check(candidates, "insufficient valid onsets")
        _, n, when, error = min(candidates)
        moments.append(dict(beat=n,onset=when,prediction_error_us=error,
                            start=when-2,end=when+3))
    check(moments[0]["start"]>=0 and moments[-1]["end"]<=(trace[-1][1]-first)/1e6,"timeline bounds")
    return moments

def render_input(folder, picks):
    # Original briefing animation, not a recording or rendered gameplay frame.
    for idx, p in enumerate(picks):
        accent = ["0x58E3BF","0xFFBE66","0xB9A3FF"][idx]
        value = p["prediction_error_us"]/1000
        fmt = ("color=c=0x0B1221:s=320x180:r=30:d=6,drawgrid=w=32:h=32:c=0x1A293F@0.6:t=1,"
               f"drawbox=x=19:y=24:w=4:h=15:c={accent}:t=fill,"
               f"drawtext=font=Sans:text='RHYTHM    /    {idx+1:02d}':x=31:y=25:fontsize=12:fontcolor={accent},"
               f"drawtext=font=Sans:text='BEAT   {p['beat']:03d}':x=18:y=54:fontsize=26:fontcolor=white,"
               f"drawtext=font=Sans:text='PREDICTION    {value:+.2f} ms':x=20:y=94:fontsize=11:fontcolor={accent},"
               "drawbox=x=20:y=120:w=276:h=3:c=0x344960:t=fill,"
               f"drawtext=font=Sans:text='●':x='20+276*mod(n+15,30)/30':y=113:fontsize=13:fontcolor={accent},"
               "drawbox=x=258:y=20:w=35:h=35:c=white:t=fill:enable='eq(n,75)'")
        ff("-f","lavfi","-i",fmt,"-c:v","libx264","-threads","2","-pix_fmt","yuv420p",folder/f"{idx+1}.mp4")
    ff("-ss","2","-i",folder/"1.mp4","-frames:v","1","-threads","1",folder/"photo.png")
    with wave.open(str(folder/"pulse.wav"),"wb") as wav:
        wav.setparams((1,2,48000,0,"NONE",""))
        for p in picks:
            buf=bytearray(48000*5*2)
            onset=round((p["onset"]-p["start"])*48000)
            for n in range(2400):
                struct.pack_into("<h",buf,2*(n+onset),int(17000*math.sin(n*0.13)))
            wav.writeframes(buf)
    lines=[]
    for k in range(3):
        lines.append(f"{k+1}\n00:00:{5*k:02d},000 --> 00:00:{5*k+5:02d},000\nDamar   /   0{k+1}")
    (folder/"captions.srt").write_text("\n\n".join(lines)+"\n",encoding="utf8")

def correct(frames):
    return len(frames)==3 and all(abs(a-b)<=1 for a,b in zip(frames,(60,210,360)))

def main():
    binary = Path(sys.argv[1]).resolve(strict=True)
    trace = Path(sys.argv[2]).resolve(strict=True)
    root = Path(sys.argv[3]).absolute()
    root.mkdir()
    work = root/"work"
    src = work/"simbion-source"
    src.mkdir(parents=True)
    picks = choose(json.loads(trace.read_text()))
    render_input(src,picks)
    incoming = {p.name:sha(p) for p in src.iterdir()}
    env = {**os.environ,"DAMAR_RUST_DATA_DIR":str(root/"state"),"DAMAR_WORKSPACE":str(work)}
    def task(label,text):
        out=run([binary,"simbion","--approve",text],env=env,stdout=PIPE,timeout=140)
        data=json.loads(out.stdout)
        (root/(label+".json")).write_bytes(out.stdout)
        check(out.returncode==0 and data["result"]["receipt"]["verified"] is True,label+" unverified")
        return work/data["result"]["id"]
    line="Ritme ketukan "+str(picks[1]["beat"])
    subtitle=task("subtitle","Ubah subtitle 2 menjadi "+line)
    caption=(src/"captions.srt").read_text().replace("Damar   /   02",line)
    check((subtitle/"captions.srt").read_text()==caption,"subtitle text or timing")
    cover=task("cover","Buat sampul berlapis dari foto")
    video=task("edit","Susun tiga klip jadi video 15 detik")
    # Verify the actual brightness marker in the user's media, never a window.
    raw=ff("-i",video/"result.mp4","-vf","crop=16:16:264:26,format=gray","-threads","1","-f","rawvideo","-",capture=True)
    check(len(raw)==450*256,"frame count")
    bright=[n for n in range(450) if sum(raw[n*256:(n+1)*256])/256>175]
    check(correct(bright),"marker")
    check(not correct([bright[0],bright[1]+2,bright[2]]),"drift detector")
    original=json.loads((root/"edit.json").read_text())["result"]["receipt"]
    check(sha(video/"revision.blend")!=original["artifacts"]["project.blend"],"version detector")
    check(incoming=={p.name:sha(p) for p in src.iterdir()},"changed source")
    report=dict(moments=picks,trace_digest=sha(trace),media_frames=len(raw)//256,
                markers=bright,drift_rejected=True,nonoverlap=True,
                source="Godot PCM detections, synthetic telemetry clips",
                artifacts={k:v.name for k,v in dict(video=video,cover=cover,subtitle=subtitle).items()})
    (root/"report.json").write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2))

if __name__=="__main__":
    main()
