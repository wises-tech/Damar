#!/usr/bin/env python3
"""TRELLIS v1 worker for Damar Wises 3D. Linux + NVIDIA >=16 GB VRAM.

Contract: --input <image> --output <glb> --prompt <text> --seed <n>
--triangle-budget <n>. Exit 0 only when a GLB was written.
Install: clone https://github.com/microsoft/TRELLIS --recursive and run
its setup.sh, then point DAMAR_3D_TRELLIS1_CMD at this script with that
environment's python (DAMAR_3D_PYTHON).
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
    args = ap.parse_args()

    try:
        import torch
        from PIL import Image
        from trellis.pipelines import TrellisImageTo3DPipeline
        from trellis.utils import postprocessing_utils
    except ImportError as e:
        print(f"TRELLIS v1 dependencies missing: {e}. Install TRELLIS first.",
              file=sys.stderr)
        return 3
    if not torch.cuda.is_available():
        print("TRELLIS v1 needs a CUDA GPU; none visible", file=sys.stderr)
        return 3
    vram_gb = torch.cuda.get_device_properties(0).total_memory / 1e9
    print(f"TRELLIS v1 gpu={torch.cuda.get_device_name(0)} vram={vram_gb:.1f}GB")
    if vram_gb < 15:
        print("TRELLIS v1 needs about 16 GB VRAM", file=sys.stderr)
        return 3
    if not os.path.isfile(args.input):
        print(f"input image not found: {args.input}", file=sys.stderr)
        return 2
    model_id = os.environ.get("DAMAR_3D_TRELLIS1_MODEL", "microsoft/TRELLIS-image-large")
    pipeline = TrellisImageTo3DPipeline.from_pretrained(model_id)
    pipeline.cuda()
    image = Image.open(args.input).convert("RGB")
    outputs = pipeline.run(image, seed=args.seed)
    glb = postprocessing_utils.to_glb(
        outputs["gaussian"][0], outputs["mesh"][0],
        simplify=0.95, texture_size=1024)
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    glb.export(args.output)
    if not os.path.isfile(args.output) or os.path.getsize(args.output) == 0:
        print("export produced no file", file=sys.stderr)
        return 5
    print(f"wrote {args.output} {os.path.getsize(args.output)} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
