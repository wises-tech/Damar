"""Create synthetic Indonesian speech samples and one silence control in a new directory."""
from pathlib import Path
from subprocess import run
import sys
out=Path(sys.argv[1])
out.mkdir()
for index,(text,rate) in enumerate([("Cuaca Semarang.",134),
    ("Perbesar globe lalu fokus ke Jakarta.",134),
    ("Perbesar glob. Lalu fokus ke Jakarta.",125),
    ("Perbesar glob, lalu fokus ke Jakarta.",155),
    ("Damar. Perbesar globe, lalu fokus ke Jakarta.",146),("Zoom ke Jakarta.",137),("Perbesar peta Jakarta.",133),("Fokus ke Jakarta.",138)]):
    raw=out/f"input{index}.wav"
    run(["espeak-ng","-v","id","-s",str(rate),"-w",str(raw),text],check=True)
    run(["ffmpeg","-v","error","-nostdin","-i",str(raw),"-af","apad=pad_dur=0.6",
         "-ar","16000","-ac","1",str(out/f"{index}.wav")],check=True)
run(["ffmpeg","-v","error","-nostdin","-f","lavfi","-i","anullsrc=r=16000:cl=mono","-t","2",str(out/"8.wav")],check=True)
