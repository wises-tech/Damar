"""Only creates synthetic sources in a NEW directory. No capture or network."""
from pathlib import Path
import math
import struct
import subprocess
import sys
import wave

folder = Path(sys.argv[1]) / "simbion-source"
folder.mkdir(parents=True)
for n, video in enumerate(("testsrc2", "smptebars", "testsrc"), 1):
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                    video+"=size=320x180:duration=6:rate=30", "-threads", "2", "-pix_fmt",
                    "yuv420p", "-c:v", "libx264", str(folder / f"{n}.mp4")], check=True)
with wave.open(str(folder / "pulse.wav"), "wb") as f:
    f.setparams((1, 2, 48000, 0, "NONE", ""))
    # A short nonmusical timing pulse at 1, 6 and 11 seconds.
    block = bytearray(48000*5*2)
    for i in range(2400):
        struct.pack_into("<h", block, 2*(48000+i), int(18000*math.sin(i*0.13)))
    f.writeframes(block * 3)
(folder / "captions.srt").write_text("1\n00:00:00,000 --> 00:00:05,000\nDamar 01\n\n2\n00:00:05,000 --> 00:00:10,000\nDamar 02\n", encoding="utf8")
(folder / "scene.json").write_text('{"judul":"🌋 é 初","take":1}\n', encoding="utf8")
subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", "1", "-i",
                str(folder / "1.mp4"), "-frames:v", "1", "-threads", "1", str(folder / "photo.png")], check=True)
