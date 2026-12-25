#!/usr/bin/env python3
"""Damar text-to-video worker. One contract for every backend.

Contract (called by Damar Rust core):
  worker_t2v.py --backend <id> --prompt <text> --output <mp4>
    --duration-sec <n> --fps <n> --width <n> --height <n> --seed <n>
    [--image <path>] [--negative-prompt <text>]

Backends: wan22-ti2v-5b, wan22-t2v-a14b, ltx-video-t2v, cogvideox-5b-t2v.
Needs an NVIDIA CUDA GPU. Without CUDA it exits 3 with a clear message,
it never writes a fake video. Weights download from Hugging Face on
first run on the GPU machine only.
"""
import argparse
import sys

MODELS = {
    "wan22-ti2v-5b": "Wan-AI/Wan2.2-TI2V-5B-Diffusers",
    "wan22-t2v-a14b": "Wan-AI/Wan2.2-T2V-A14B-Diffusers",
    "ltx-video-t2v": "Lightricks/LTX-Video",
    "cogvideox-5b-t2v": "zai-org/CogVideoX-5b",
}


def fail(msg, code=2):
    print(f"worker_t2v: {msg}", file=sys.stderr)
    return code


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", required=True, choices=sorted(MODELS))
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--negative-prompt", default="")
    ap.add_argument("--output", required=True)
    ap.add_argument("--duration-sec", type=int, default=5)
    ap.add_argument("--fps", type=int, default=24)
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=720)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--image", default=None)
    ap.add_argument("--steps", type=int, default=30)
    ap.add_argument("--dry-run", action="store_true",
                    help="validate arguments and environment, generate nothing")
    args = ap.parse_args()

    if not args.prompt.strip():
        return fail("prompt kosong")
    if not (2 <= args.duration_sec <= 10):
        return fail("duration-sec harus 2 sampai 10")
    if args.fps not in (24, 30):
        return fail("fps harus 24 atau 30")
    if args.width % 16 or args.height % 16:
        return fail("width dan height harus kelipatan 16")
    frames = args.duration_sec * args.fps
    print(f"backend={args.backend} model={MODELS[args.backend]} "
          f"frames={frames} size={args.width}x{args.height} seed={args.seed}")

    try:
        import torch
    except ImportError:
        return fail("torch belum terpasang, jalankan install-t2v.sh di mesin GPU", 3)
    if not torch.cuda.is_available():
        return fail("CUDA tidak tersedia, text-to-video butuh NVIDIA GPU", 3)
    vram_mb = torch.cuda.get_device_properties(0).total_memory // (1024 * 1024)
    print(f"cuda device={torch.cuda.get_device_name(0)} vram_mb={vram_mb}")
    if args.dry_run:
        print("dry-run ok, tidak ada video dibuat")
        return 0

    try:
        from diffusers.utils import export_to_video
    except ImportError:
        return fail("diffusers belum terpasang, jalankan install-t2v.sh", 3)

    model_id = MODELS[args.backend]
    gen = torch.Generator(device="cuda").manual_seed(args.seed)
    common = dict(prompt=args.prompt, num_frames=frames,
                  width=args.width, height=args.height,
                  num_inference_steps=args.steps, generator=gen)
    if args.negative_prompt:
        common["negative_prompt"] = args.negative_prompt

    if args.backend.startswith("wan22"):
        from diffusers import WanPipeline
        pipe = WanPipeline.from_pretrained(model_id, torch_dtype=torch.bfloat16)
        pipe.enable_model_cpu_offload()
        result = pipe(**common)
    elif args.backend == "ltx-video-t2v":
        from diffusers import LTXPipeline
        pipe = LTXPipeline.from_pretrained(model_id, torch_dtype=torch.bfloat16)
        pipe.enable_model_cpu_offload()
        result = pipe(**common)
    else:
        from diffusers import CogVideoXPipeline
        pipe = CogVideoXPipeline.from_pretrained(model_id, torch_dtype=torch.bfloat16)
        pipe.enable_model_cpu_offload()
        pipe.vae.enable_tiling()
        # CogVideoX native cadence is 8 fps, 49 frames max per pass.
        common["num_frames"] = min(frames, 49)
        result = pipe(**common)

    export_to_video(result.frames[0], args.output, fps=args.fps)
    print(f"wrote {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
