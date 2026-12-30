"""Exercise the optional local speaker models without opening the microphone."""
import io
import sys
import unittest
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src/voice/local"))
import speaker_check


class SpeakerTests(unittest.TestCase):
    def test_frame_labels(self):
        for pair in [4, 5, 6]:
            self.assertEqual(speaker_check.classify([1]*80 + [pair]*12), "mixed")
        self.assertEqual(speaker_check.classify([2]*32 + [0]*20 + [3]*32), "mixed")
        self.assertEqual(speaker_check.classify([0]*50 + [3]*24 + [6]*2), "ok")
        self.assertEqual(speaker_check.classify([0]*50), "no-speech")

    def test_local_models(self):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", "NONE"))
            noise = np.random.default_rng(1).normal(0, 300, 32000)
            wav.writeframes(noise.astype("<i2").tobytes())
        directory = ROOT / "data/voice/models"
        self.assertEqual(speaker_check.check(buf.getvalue(), directory), {"status": "no-speech"})
        with self.assertRaises(ValueError):
            speaker_check.check(buf.getvalue()[:-100], directory)


if __name__ == "__main__":
    unittest.main()
