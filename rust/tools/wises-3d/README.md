# Wises 3D generator

Damar Core endpoint: `GET /api/wises/3d/status`,
`POST /api/wises/3d/job`, `GET /api/wises/3d/jobs`,
`GET /api/wises/3d/job/<id>`, `GET /api/wises/3d/output/<id>.glb`.

Job body example:

```json
{ "prompt": "kursi kayu coklat", "backend": "auto", "output_format": "glb",
  "seed": 42, "triangle_budget": 60000 }
```

Neural backends need a concept image: `image_path` on the Core machine or
`image_base64` (PNG, JPEG, or WebP, decoded at most 2.5 MB).

## Backends, honest hardware

- procedural: built into Rust, runs anywhere, writes a real GLB
  synchronously. Parametric prop generator (chair, table, tree, house,
  robot, sword, car, rocket, lamp, book, orb shrine, sculpture), shape
  inferred from the prompt or set with `shape`. Not a neural model.
- triposr: TripoSR, MIT, image to 3D, NVIDIA about 6 GB VRAM or explicit
  CPU mode. Worker: `worker_triposr.py`, install: `install-triposr.ps1`.
- trellis1: TRELLIS v1, MIT core, Linux NVIDIA 16 GB. Worker:
  `worker_trellis1.py`, install: `install-trellis.sh trellis1`.
- trellis2: TRELLIS.2, MIT model and code, Linux NVIDIA 24 GB, PBR GLB.
  Worker: `worker_trellis2.py`, install: `install-trellis.sh trellis2`.
  Some upstream dependencies carry separate non-commercial licenses;
  verify the export path before commercial sale of output.

On the owner PC (Intel UHD 770, no NVIDIA) only procedural runs. Neural
jobs are refused with the exact requirement instead of fake success.
That is by design until a GPU machine or rented GPU runs Core or the
worker environment is installed there.

## Worker contract

Core runs the configured command as:

```
<cmd> --input <image> --output <glb> --prompt <text> --seed <n> --triangle-budget <n>
```

Configure per backend with `DAMAR_3D_TRELLIS2_CMD`,
`DAMAR_3D_TRELLIS1_CMD`, `DAMAR_3D_TRIPOSR_CMD`. A `.py` command runs
through `DAMAR_3D_PYTHON` (default `python` on Windows, `python3`
elsewhere). TripoSR CPU mode needs `DAMAR_3D_TRIPOSR_ALLOW_CPU=1`.
Worker timeout: `DAMAR_3D_WORKER_TIMEOUT_S`, default 1800.

Core validates the produced GLB (magic, version, length, meshes,
triangles, budget, SHA-256) before marking a job completed. Failed or
timed-out workers mark the job failed with the log tail. Job records:
`wises-3d-jobs.json` in the Core data dir, outputs in
`wises-3d-output/`, uploaded inputs in `wises-3d-input/`.
