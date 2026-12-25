#!/usr/bin/env python3
"""TRELLIS.2 worker for Damar Wises 3D. Linux + NVIDIA >=24 GB VRAM.

Contract: --input <image> --output <glb> --prompt <text> --seed <n>
--triangle-budget <n>. Exit 0 only when a GLB was written.
Model microsoft/TRELLIS.2-4B is MIT. Note the upstream default background
remover and some rasterizer dependencies carry separate non-commercial
licenses; verify the export path before selling output commercially.
Install: clone https://github.com/microsoft/TRELLIS.2 --recursive and run
its setup.sh in a CUDA 12.4 environment, then point
DAMAR_3D_TRELLIS2_CMD at this script with that environment's python
(DAMAR_3D_PYTHON).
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
    ap.add_argument("--pipeline-type",
                    default=os.environ.get("DAMAR_3D_TRELLIS2_PIPELINE", "1024_cascade"))
    args = ap.parse_args()

    os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR", "1")
    try:
        import torch
        from PIL import Image
        import o_voxel
        from trellis2.pipelines import Trellis2ImageTo3DPipeline
    except ImportError as e:
        print(f"TRELLIS.2 dependencies missing: {e}. Install TRELLIS.2 first.",
              file=sys.stderr)
        return 3
    if not torch.cuda.is_available():
        print("TRELLIS.2 needs a CUDA GPU; none visible", file=sys.stderr)
        return 3
    vram_gb = torch.cuda.get_device_properties(0).total_memory / 1e9
    print(f"TRELLIS.2 gpu={torch.cuda.get_device_name(0)} vram={vram_gb:.1f}GB")
    if vram_gb < 23:
        print("TRELLIS.2 needs about 24 GB VRAM", file=sys.stderr)
        return 3
    if not os.path.isfile(args.input):
        print(f"input image not found: {args.input}", file=sys.stderr)
        return 2
    torch.manual_seed(args.seed)
    model_id = os.environ.get("DAMAR_3D_TRELLIS2_MODEL", "microsoft/TRELLIS.2-4B")
    pipeline = Trellis2ImageTo3DPipeline.from_pretrained(model_id)
    pipeline.cuda()
    image = Image.open(args.input).convert("RGB")
    try:
        mesh = pipeline.run(image, seed=args.seed,
                            pipeline_type=args.pipeline_type)[0]
    except TypeError:
        mesh = pipeline.run(image)[0]
    mesh.simplify(16777216)
    glb = o_voxel.postprocess.to_glb(
        vertices=mesh.vertices, faces=mesh.faces,
        attr_volume=mesh.attrs, coords=mesh.coords,
        attr_layout=mesh.layout, voxel_size=mesh.voxel_size,
        aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],
        decimation_target=max(1000, args.triangle_budget),
        texture_size=int(os.environ.get("DAMAR_3D_TRELLIS2_TEXTURE", "1024")),
    )
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    glb.export(args.output)
    if not os.path.isfile(args.output) or os.path.getsize(args.output) == 0:
        print("export produced no file", file=sys.stderr)
        return 5
    print(f"wrote {args.output} {os.path.getsize(args.output)} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
