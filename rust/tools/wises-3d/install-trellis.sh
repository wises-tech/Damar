#!/usr/bin/env bash
# Install TRELLIS.2 (default) or TRELLIS v1 on a Linux NVIDIA machine.
# Usage: install-trellis.sh [trellis2|trellis1] [install-root]
set -euo pipefail
WHICH="${1:-trellis2}"
ROOT="${2:-$HOME/damar-3d}"
mkdir -p "$ROOT"
command -v nvidia-smi >/dev/null || { echo "nvidia-smi not found; TRELLIS needs an NVIDIA GPU"; exit 1; }
nvidia-smi --query-gpu=name,memory.total --format=csv
if [ "$WHICH" = "trellis2" ]; then
  [ -d "$ROOT/TRELLIS.2" ] || git clone --recursive https://github.com/microsoft/TRELLIS.2.git "$ROOT/TRELLIS.2"
  cd "$ROOT/TRELLIS.2" && ./setup.sh --new-env --basic --flash-attn --diffoctreerast --spconv --mipgaussian --kaolin --nvdiffrast || ./setup.sh
  echo "Set for Damar Core: DAMAR_3D_TRELLIS2_CMD=<repo>/rust/tools/wises-3d/worker_trellis2.py"
  echo "DAMAR_3D_PYTHON=<trellis2 env python>  (needs about 24 GB VRAM)"
else
  [ -d "$ROOT/TRELLIS" ] || git clone --recursive https://github.com/microsoft/TRELLIS.git "$ROOT/TRELLIS"
  cd "$ROOT/TRELLIS" && ./setup.sh --new-env --basic --xformers --flash-attn --diffoctreerast --spconv --mipgaussian --kaolin --nvdiffrast || ./setup.sh
  echo "Set for Damar Core: DAMAR_3D_TRELLIS1_CMD=<repo>/rust/tools/wises-3d/worker_trellis1.py"
  echo "DAMAR_3D_PYTHON=<trellis env python>  (needs about 16 GB VRAM)"
fi
