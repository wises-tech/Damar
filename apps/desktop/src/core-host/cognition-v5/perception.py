"""Local read-only measurement. No device capture or network."""
import asyncio
OCR_TEXT_LIMIT = 2000
import hashlib
import io
import json
import re
import subprocess
import sys
import tempfile
import wave
from pathlib import Path


async def visual(path):
    from PIL import Image, ImageStat
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.storage import StorageFile, FileAccessMode
    from winrt.windows.graphics.imaging import BitmapDecoder
    with Image.open(path) as im:
        if im.width * im.height > 12000000 or max(im.size) > OcrEngine.max_image_dimension:
            raise ValueError("IMAGE_LIMIT")
        contrast = round(ImageStat.Stat(im.convert("L")).stddev[0], 2)
        dimensions = list(im.size)
    file = await StorageFile.get_file_from_path_async(str(path))
    stream = await file.open_async(FileAccessMode.READ)
    decoder = await BitmapDecoder.create_async(stream)
    bitmap = await decoder.get_software_bitmap_async()
    engine = OcrEngine.try_create_from_user_profile_languages()
    if not engine:
        raise ValueError("OCR_UNAVAILABLE")
    result = await engine.recognize_async(bitmap)
    text = result.text.strip()
    return dict(kind="visual", dimensions=dimensions, contrast=contrast,
                language=engine.recognizer_language.language_tag,
                lines=len(result.lines), text=text[:OCR_TEXT_LIMIT], truncated=len(text)>OCR_TEXT_LIMIT,
                decision="CHECK_SOURCE" if not text or contrast<12 or len(text)>OCR_TEXT_LIMIT else "OCR_ONLY")


def audio(path, payload):
    with wave.open(str(path), "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (16000,1,2):
            raise ValueError("PCM16_MONO_16KHZ_REQUIRED")
        n=wav.getnframes()
        if not 0<n<=16000*60:
            raise ValueError("DURATION_LIMIT")
        raw=wav.readframes(n)
        if len(raw)!=2*n:
            raise ValueError("SHORT_AUDIO")
    samples=memoryview(raw).cast("h")
    rms=round((sum(x*x for x in samples)/n)**0.5)
    clipped=sum(abs(x)>=32760 for x in samples)/n
    result=dict(kind="speech",samples=n,rms=rms,clipped=round(clipped,5),
                decision="CHECK_SOURCE",replayed=False)
    if rms<30:
        return result
    def transcribe(beam):
        cmd=[payload["binary"],"-m",payload["model"],"-f",str(path),"-l",payload["language"],
             "-t","4","-nt","-np","-bs",str(beam),"-bo","1","-nf"]
        proc=subprocess.run(cmd,capture_output=True,timeout=45,check=True,
                            creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        return " ".join(proc.stdout.decode("utf8").split())
    first=transcribe(1)
    result.update(text=first[:480],truncated=len(first)>480)
    weak=not first or rms<350 or clipped>0.01 or len(first)>480
    if weak or payload["recheck"]:
        second=transcribe(5)
        norm=lambda x: re.findall(r"\w+",x.casefold())
        same=bool(norm(first)) and norm(first)==norm(second)
        result.update(replayed=True,agreement=same,alternative=second[:180] if not same else "")
        weak=weak or not same
    if not weak:
        result.update(decision="TRANSCRIPT_ONLY")
    return result


def measure(p):
    src=Path(p["path"])
    with src.open("rb") as f:
        data=f.read(16000001)
    if len(data)>16000000 or hashlib.sha256(data).hexdigest()!=p["digest"]:
        raise ValueError("VERSION_CHANGED")
    with tempfile.TemporaryDirectory(prefix="damar-perception-") as folder:
        path=Path(folder)/("snapshot"+src.suffix.lower())
        path.write_bytes(data)
        result=audio(path,p) if path.suffix==".wav" else asyncio.run(visual(path))
    result["sha256"]=p["digest"]
    return result


def screen_answer(data):
    if len(data)>16000000 or not data.startswith(b"BM"):
        raise ValueError("BAD_SCREEN")
    with tempfile.TemporaryDirectory(prefix="damar-screen-") as directory:
        image=Path(directory)/"region.bmp"
        image.write_bytes(data)
        return asyncio.run(visual(image))


def error_answer(exc):
    return {"error":str(exc) if type(exc)==ValueError and re.fullmatch("[A-Z0-9_]+",str(exc)) else type(exc).__name__}


if __name__=="__main__":
    if sys.argv[1:]==["--screen-worker"]:
        # Warm OCR loop for Rust Core: one header line with the BMP byte
        # count followed by exactly that many raw bytes. One JSON line back.
        # Keeps Python/WinRT/PIL imports alive between screenshots.
        while True:
            header=sys.stdin.buffer.readline()
            if not header:
                break
            try:
                size=int(header.strip())
                if size<=0 or size>16000000:
                    raise ValueError("BAD_SCREEN")
                data=sys.stdin.buffer.read(size)
                if len(data)!=size:
                    raise ValueError("SHORT_SCREEN")
                answer=screen_answer(data)
            except Exception as exc:
                answer=error_answer(exc)
            sys.stdout.write(json.dumps(answer,ensure_ascii=False)+"\n")
            sys.stdout.flush()
        sys.exit(0)
    try:
        if sys.argv[1:]==["--screen"]:
            answer=screen_answer(sys.stdin.buffer.read(16000001))
        else:
            answer=measure(json.load(sys.stdin.buffer))
    except Exception as exc:
        answer=error_answer(exc)
    print(json.dumps(answer,ensure_ascii=False),end="")
