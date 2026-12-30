#!/usr/bin/env python3
"""voice-fx-bridge-f0 — pengukuran F0 untuk hasil voice-fx-bridge-verify.

Membaca results-bridge.json + WAV di folder --out, mengukur F0 median (HPS,
estimator yang sama dengan voice-fx-verify.py) tiap render, menghitung delta
semitone terhadap render base, lalu menambahkan bukti terkontrol: FX dengan
parameter HASIL JEMBATAN (pitch +6 / preset jarvis dari currentVoiceFx yang
terkirim) diterapkan offline pada WAV base yang sama persis — mengisolasi
pergeseran dari variansi stokastik sintesis Supertonic.

Hasil ditulis kembali ke results-bridge.json (kunci "f0").
"""
import argparse
import importlib.util
import json
import math
import os
import sys

import numpy as np


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--verify-script", required=True,
                    help="path scripts/voice-fx-verify.py (sumber estimate_f0/read_wav)")
    ap.add_argument("--service-dir", required=True,
                    help="path src/voice/local (sumber voice_fx.py)")
    args = ap.parse_args()

    verify = load_module("voice_fx_verify", args.verify_script)
    sys.path.insert(0, args.service_dir)
    import voice_fx

    results_path = os.path.join(args.out, "results-bridge.json")
    with open(results_path, encoding="utf-8") as fh:
        results = json.load(fh)

    f0sec = {"method": "HPS median (voice-fx-verify.estimate_f0)", "renders": {}}
    base_f0 = None
    for name in ("base", "plus6", "jarvis", "defaults"):
        case = results.get("cases", {}).get(name) or {}
        render = case.get("render") or {}
        fname = render.get("file")
        if not fname:
            continue
        y, sr = verify.read_wav(os.path.join(args.out, fname))
        f0 = verify.estimate_f0(y, sr)
        f0sec["renders"][name] = {"file": fname, "f0_hz": f0,
                                  "duration_s": round(len(y) / sr, 3)}
        if name == "base":
            base_f0 = f0
        print(f"[f0] {name}: {f0}")
    if base_f0:
        for name, r in f0sec["renders"].items():
            if r.get("f0_hz"):
                r["semitones_vs_base"] = round(12.0 * math.log2(r["f0_hz"] / base_f0), 2)

    # Bukti terkontrol pada WAV base yang sama, parameter dari jembatan.
    base_file = results["cases"]["base"]["render"]["file"]
    y0, sr0 = verify.read_wav(os.path.join(args.out, base_file))
    controlled = {"base_f0_hz": base_f0}
    plus6_fx = (results["cases"].get("plus6", {}).get("headers", {}) or {}).get("sentFx") or {}
    jarvis_fx = (results["cases"].get("jarvis", {}).get("headers", {}) or {}).get("sentFx") or {}
    if plus6_fx:
        y2, info = voice_fx.apply_voice_fx(
            y0.copy(), sr0,
            pitch_semitones=float(plus6_fx.get("pitch_semitones") or 0.0),
            style=plus6_fx.get("style", "normal"),
            params=plus6_fx.get("fx"))
        f0 = verify.estimate_f0(y2, sr0)
        controlled["bridged_plus6_on_base"] = {
            "params": plus6_fx, "f0_hz": f0,
            "semitones_vs_base": (round(12.0 * math.log2(f0 / base_f0), 2) if f0 and base_f0 else None),
            "fx_ms": round(info["ms"], 1)}
        print(f"[f0] controlled plus6: {f0} delta={controlled['bridged_plus6_on_base']['semitones_vs_base']} st")
    if jarvis_fx:
        y3, info3 = voice_fx.apply_voice_fx(
            y0.copy(), sr0,
            pitch_semitones=float(jarvis_fx.get("pitch_semitones") or 0.0),
            style=jarvis_fx.get("style", "jarvis"),
            params=jarvis_fx.get("fx"))
        f0 = verify.estimate_f0(y3, sr0)
        controlled["bridged_jarvis_on_base"] = {
            "params": jarvis_fx, "f0_hz": f0,
            "semitones_vs_base": (round(12.0 * math.log2(f0 / base_f0), 2) if f0 and base_f0 else None),
            "fx_ms": round(info3["ms"], 1)}
        print(f"[f0] controlled jarvis: {f0} delta={controlled['bridged_jarvis_on_base']['semitones_vs_base']} st")
    f0sec["controlled_on_base_wav"] = controlled
    f0sec["note"] = ("Render service adalah sintesis stokastik terpisah; delta "
                     "antar-render tercampur variansi sintesis. controlled_on_base_wav "
                     "menerapkan parameter hasil jembatan pada WAV base yang sama "
                     "dan merupakan bukti pergeseran yang terisolasi.")
    results["f0"] = f0sec
    with open(results_path, "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2, ensure_ascii=False)
    print("[done] F0 tertulis ke results-bridge.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
