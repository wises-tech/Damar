#!/usr/bin/env python3
"""TripoSR worker for Damar Wises 3D.

Contract: --input <image> --output <glb> --prompt <text> --seed <n>
--triangle-budget <n>. Exit 0 only when a GLB was written.
MIT model: stabilityai/TripoSR. Needs torch + tsr (TripoSR repo) + rembg.
GPU about 6 GB VRAM, or CPU when DAMAR_3D_TRIPOSR_ALLOW_CPU=1 is set in
Core and this worker is pointed at it. CPU is slow; that is expected.
"""
import argparse
import os
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--prompt", default="")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--triangle-budget", type=int, default=60000)
    ap.add_argument("--mc-resolution", type=int,
                    default=int(os.environ.get("DAMAR_3D_TRIPOSR_MC_RES", "256")))
    ap.add_argument("--no-remove-bg", action="store_true")
    args = ap.parse_args()

    try:
        import numpy as np
        import torch
        from PIL import Image
        from tsr.system import TSR
        from tsr.utils import remove_background, resize_foreground
    except ImportError as e:
        print(f"TripoSR dependencies missing: {e}. Run install-triposr first.",
              file=sys.stderr)
        return 3

    if not os.path.isfile(args.input):
        print(f"input image not found: {args.input}", file=sys.stderr)
        return 2
    torch.manual_seed(args.seed)
    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    print(f"TripoSR device={device} mc_resolution={args.mc_resolution}")
    model_id = os.environ.get("DAMAR_3D_TRIPOSR_MODEL", "stabilityai/TripoSR")
    model = TSR.from_pretrained(model_id, config_name="config.yaml",
                                weight_name="model.ckpt")
    model.renderer.set_chunk_size(8192)
    model.to(device)

    image = Image.open(args.input)
    if args.no_remove_bg:
        image = np.array(image.convert("RGB"))
    else:
        import rembg
        image = remove_background(image, rembg.new_session())
        image = resize_foreground(image, 0.85)
        image = np.array(image).astype(np.float32) / 255.0
        image = image[:, :, :3] * image[:, :, 3:4] + (1 - image[:, :, 3:4]) * 0.5
        image = Image.fromarray((image * 255.0).astype(np.uint8))

    with torch.no_grad():
        scene_codes = model([image], device=device)
    meshes = model.extract_mesh(scene_codes, has_vertex_color=True,
                                resolution=args.mc_resolution)
    mesh = meshes[0]
    faces = len(getattr(mesh, "faces", []))
    print(f"mesh faces={faces} budget={args.triangle_budget}")
    if faces > args.triangle_budget:
        # Core re-checks the budget; fail here with a clear message instead
        # of silently shipping an over-budget asset.
        print("triangle budget exceeded; lower DAMAR_3D_TRIPOSR_MC_RES "
              "or raise triangle_budget", file=sys.stderr)
        return 4
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    mesh.export(args.output)
    if not os.path.isfile(args.output) or os.path.getsize(args.output) == 0:
        print("export produced no file", file=sys.stderr)
        return 5
    print(f"wrote {args.output} {os.path.getsize(args.output)} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
