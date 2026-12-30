"""Run with DAMAR_TEST_SPEECH pointing to the standard whisper.cpp jfk.wav."""
import hashlib
import subprocess
import io
import sys
import json
import os
import tempfile
import unittest
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from perception import measure


class Perception(unittest.TestCase):
    def test_real_pixels_and_version(self):
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/"input.png"
            im=Image.new("RGB",(640,180),"white")
            im.save(f)
            data={"path":str(f),"digest":hashlib.sha256(f.read_bytes()).hexdigest()}
            self.assertEqual(measure(data)["decision"],"CHECK_SOURCE")
            ImageDraw.Draw(im).text((40,50),"DAMAR 2075",font=ImageFont.truetype("arial.ttf",54),fill="black")
            im.save(f)
            with self.assertRaisesRegex(ValueError,"VERSION_CHANGED"):
                measure(data)
            data["digest"]=hashlib.sha256(f.read_bytes()).hexdigest()
            self.assertEqual(measure(data)["text"],"DAMAR 2075")

    def test_screen_region_ocr(self):
        image=Image.new("RGB",(640,180),"white")
        ImageDraw.Draw(image).text((40,50),"DAMAR 2075",font=ImageFont.truetype("arial.ttf",54),fill="black")
        payload=io.BytesIO()
        # Match the 32-bit top-down GDI capture layout, including unused zero alpha.
        image.convert("RGBA").save(payload,format="BMP")
        bmp=bytearray(payload.getvalue())
        stride=image.width*4
        bmp[22:26]=(-image.height).to_bytes(4,"little",signed=True)
        bmp[54:]=b"".join(reversed([bmp[i:i+stride] for i in range(54,len(bmp),stride)]))
        bmp[57::4]=bytes(image.width*image.height)
        proc=subprocess.run([sys.executable,"-X","utf8",str(Path(__file__).with_name("perception.py")),"--screen"],
                            input=bmp,capture_output=True,check=True,timeout=8)
        result=json.loads(proc.stdout)
        self.assertEqual(result["text"],"DAMAR 2075")
        self.assertNotIn("imageBase64",result)

    @unittest.skipUnless(os.getenv("DAMAR_TEST_SPEECH"),"speech fixture not configured")
    def test_real_speech(self):
        path=Path(os.environ["DAMAR_TEST_SPEECH"])
        data=dict(path=str(path),digest=hashlib.sha256(path.read_bytes()).hexdigest(),language="en",
                  binary="data/voice/bin/whisper/Release/whisper-cli.exe",model="data/voice/models/ggml-base.bin")
        first=measure(dict(data,recheck=False))
        second=measure(dict(data,recheck=True))
        self.assertIn("fellow americans",first["text"].lower())
        self.assertFalse(first["replayed"])
        self.assertTrue(second["replayed"])
        self.assertTrue(second["agreement"])
        self.assertEqual(first["text"],second["text"])


if __name__=="__main__":
    unittest.main()
