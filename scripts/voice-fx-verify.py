#!/usr/bin/env python3
"""voice-fx-verify — verifikasi otomatis Voice FX Damar (headless, CPU).

1) Self-test DSP: pitch_shift pada sinus murni 220 Hz (+12 -> ~440 Hz,
   -12 -> ~110 Hz) membuktikan phase vocoder benar sebelum menyentuh TTS.
2) Menjalankan supertonic_service.py dari worktree ini (port uji 8139,
   model Supertonic 3 dari instalasi voice yang sudah ada), merender
   kalimat uji Bahasa Indonesia pada pitch -6 / 0 (base) / +6 dan mode
   Jarvis, lalu mengukur F0 median (autokorelasi) tiap WAV dan latency
   FX dari header X-Damar-Fx-Ms.

Keluar: WAV + results.json di folder --out. Kode keluar 0 bila semua
render berhasil; angka F0 dilaporkan apa adanya (bukan gate buatan).
"""
import argparse
import json
import math
import os
import subprocess
import sys
import time
import urllib.request
import wave

import numpy as np

SENTENCE = "Halo, aku Damar. Semua sistem berjalan normal."


def estimate_f0(y, sr, fmin=60.0, fmax=400.0):
    """F0 median per frame via Harmonic Product Spectrum (HPS).

    HPS dipilih karena tahan terhadap artefak phase vocoder: autokorelasi
    pada sinyal hasil PV bisa mengunci periodisitas semu, sedangkan HPS
    mencari fundamental dengan dukungan harmonik terkuat (spektrum
    dikalikan dengan salinan terdesimasi 2x/3x/4x). Frame 4096 sampel,
    zero-padding 4x -> resolusi ~2,7 Hz, interpolasi parabolik di puncak.
    """
    frame = 4096
    hop = 2048
    if len(y) < frame:
        return None
    nfft = frame * 4
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    win = np.hanning(frame)
    f0s = []
    for start in range(0, len(y) - frame, hop):
        seg = y[start:start + frame]
        if np.sqrt(np.mean(seg ** 2)) < 0.015:
            continue
        mag = np.abs(np.fft.rfft(seg * win, nfft))
        hps = np.log(mag + 1e-12)
        acc = hps.copy()
        for d in (2, 3, 4):
            dec = hps[::d]
            acc[:len(dec)] += dec
        band = (freqs >= fmin) & (freqs <= fmax)
        k = int(np.argmax(np.where(band, acc, -np.inf)))
        if 0 < k < len(acc) - 1:
            a, b, c = acc[k - 1], acc[k], acc[k + 1]
            denom = a - 2 * b + c
            frac = 0.5 * (a - c) / denom if denom != 0 else 0.0
        else:
            frac = 0.0
        f0s.append(freqs[k] + frac * (freqs[1] - freqs[0]))
    return float(np.median(f0s)) if f0s else None


def estimate_f0_fft_peak(y, sr):
    """Frekuensi dominan via FFT (untuk sinus murni self-test DSP).

    Sinus murni tidak punya harmonik, jadi HPS justru menekannya;
    untuk sinyal uji satu-frekuensi, puncak FFT adalah pengukur tepat.
    """
    seg = y[len(y) // 4: len(y) // 4 + sr // 2]
    if len(seg) == 0:
        return None
    w = seg * np.hanning(len(seg))
    mag = np.abs(np.fft.rfft(w))
    freqs = np.fft.rfftfreq(len(w), 1.0 / sr)
    return float(freqs[int(np.argmax(mag))])


def read_wav(path):
    with wave.open(path, "rb") as wf:
        sr = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0, sr


def http_post_json(url, payload, timeout=180):
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.status, dict(res.headers), res.read()


def wait_health(port, proc, timeout=180):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if proc.poll() is not None:
            raise RuntimeError(f"service mati duluan, kode {proc.returncode}")
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as res:
                if res.status == 200:
                    return json.loads(res.read())
        except Exception:
            pass
        time.sleep(0.5)
    raise RuntimeError("service tidak sehat dalam batas waktu")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--service-dir", required=True)
    ap.add_argument("--model-dir", required=True)
    ap.add_argument("--python", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--port", type=int, default=8139)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    results = {"sentence": SENTENCE, "selftest": {}, "renders": {}}

    # --- 1) Self-test DSP pada sinus murni -------------------------------
    sys.path.insert(0, args.service_dir)
    import voice_fx
    sr = 44100
    t = np.arange(sr) / sr
    sine = (0.5 * np.sin(2 * np.pi * 220.0 * t)).astype(np.float32)
    for label, st in (("plus12", 12.0), ("minus12", -12.0), ("plus6", 6.0)):
        shifted = voice_fx.pitch_shift(sine.copy(), st)
        f0 = estimate_f0_fft_peak(shifted, sr)
        results["selftest"][label] = {
            "target_hz": 220.0 * (2 ** (st / 12.0)),
            "measured_hz": f0,
            "duration_in": len(sine) / sr,
            "duration_out": len(shifted) / sr,
        }
        print(f"[selftest] {label}: target {results['selftest'][label]['target_hz']:.1f} Hz, "
              f"terukur {f0:.1f} Hz" if f0 else f"[selftest] {label}: F0 gagal diukur")

    # --- 2) Render lewat service -----------------------------------------
    script = os.path.join(args.service_dir, "supertonic_service.py")
    proc = subprocess.Popen(
        [args.python, script, args.model_dir, str(args.port)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        health = wait_health(args.port, proc)
        print(f"[service] sehat: {health}")
        cases = [
            ("base", {}),
            ("pitch-min6", {"pitch_semitones": -6}),
            ("pitch-plus6", {"pitch_semitones": 6}),
            ("jarvis", {"style": "jarvis"}),
        ]
        for name, fx in cases:
            payload = {"text": SENTENCE, "voice": "M1", "steps": 5, "lang": "id"}
            payload.update(fx)
            t0 = time.time()
            status, headers, body = http_post_json(
                f"http://127.0.0.1:{args.port}/synthesize", payload)
            wall_ms = (time.time() - t0) * 1000.0
            path = os.path.join(args.out, f"damar-voice-{name}.wav")
            with open(path, "wb") as fh:
                fh.write(body)
            y, wsr = read_wav(path)
            f0 = estimate_f0(y, wsr)
            results["renders"][name] = {
                "file": os.path.basename(path),
                "bytes": len(body),
                "duration_s": round(len(y) / wsr, 3),
                "f0_hz": f0,
                "synth_ms_header": headers.get("X-Damar-Synth-Ms"),
                "fx_ms_header": headers.get("X-Damar-Fx-Ms"),
                "fx_pitch_header": headers.get("X-Damar-Fx-Pitch"),
                "fx_style_header": headers.get("X-Damar-Fx-Style"),
                "wall_ms": round(wall_ms),
            }
            print(f"[render] {name}: F0={f0} fx_ms={headers.get('X-Damar-Fx-Ms')} "
                  f"synth_ms={headers.get('X-Damar-Synth-Ms')} wall={wall_ms:.0f} ms")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()

    base_f0 = results["renders"].get("base", {}).get("f0_hz")
    if base_f0:
        for name, r in results["renders"].items():
            if r.get("f0_hz"):
                r["semitones_vs_base"] = round(12.0 * math.log2(r["f0_hz"] / base_f0), 2)

    # --- 3) Bukti terkontrol: FX offline pada file base yang SAMA -------
    # Sintesis Supertonic bersifat stokastik (tiap POST = prosodi baru),
    # jadi delta F0 antar-render service tercampur variansi sintesis.
    # Bukti pergeseran yang bersih: terapkan voice_fx langsung pada WAV
    # base yang sama, lalu ukur delta F0-nya.
    results["method_note"] = (
        "Service renders are separate stochastic syntheses; cross-render "
        "F0 deltas include synthesis variance. offline_controlled applies "
        "voice_fx to the identical base WAV and is the controlled proof.")
    base_path = os.path.join(args.out, "damar-voice-base.wav")
    if os.path.exists(base_path):
        import struct

        def write_wav(path, y, sr_):
            pcm = (np.clip(y, -1, 1) * 32767).astype(np.int16)
            with wave.open(path, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr_)
                wf.writeframes(pcm.tobytes())

        y0, sr0 = read_wav(base_path)
        f0_base = estimate_f0(y0, sr0)
        controlled = {"base_f0_hz": f0_base}
        for name, kw in (("offline-pitch-min6", {"pitch_semitones": -6.0}),
                         ("offline-pitch-plus6", {"pitch_semitones": 6.0}),
                         ("offline-jarvis", {"pitch_semitones": 0.0, "style": "jarvis"})):
            y2, info = voice_fx.apply_voice_fx(y0.copy(), sr0, **kw)
            path = os.path.join(args.out, f"damar-voice-{name}.wav")
            write_wav(path, y2, sr0)
            f0 = estimate_f0(y2, sr0)
            controlled[name] = {
                "file": os.path.basename(path),
                "f0_hz": f0,
                "semitones_vs_base": (round(12.0 * math.log2(f0 / f0_base), 2)
                                      if f0 and f0_base else None),
                "fx_ms": round(info["ms"], 1),
                "stages": info["stages"],
            }
            print(f"[offline] {name}: F0={f0} delta={controlled[name]['semitones_vs_base']} st")
        results["offline_controlled"] = controlled
    with open(os.path.join(args.out, "results.json"), "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2, ensure_ascii=False)
    print(json.dumps(results, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
