#!/usr/bin/env bash
# Install text-to-video worker deps on a GPU machine (RunPod / Linux NVIDIA).
# Run this only where a CUDA GPU exists. Weights download on first job.
set -euo pipefail
python3 -c "import torch; assert torch.cuda.is_available(), 'CUDA tidak ada'" \
  || { echo "Butuh NVIDIA CUDA GPU. Berhenti."; exit 3; }
pip install --upgrade "diffusers>=0.35" transformers accelerate sentencepiece imageio imageio-ffmpeg
python3 "$(dirname "$0")/worker_t2v.py" --backend wan22-ti2v-5b \
  --prompt "uji kering" --output /tmp/damar-t2v-dry.mp4 --dry-run
echo "Siap. Set env di Damar, contoh:"
echo "  DAMAR_MEDIA_WAN22_TI2V_5B_CMD=/path/ke/worker_t2v.py"
echo "  DAMAR_MEDIA_LTX_VIDEO_T2V_CMD=/path/ke/worker_t2v.py"
echo "  DAMAR_MEDIA_COGVIDEOX_5B_T2V_CMD=/path/ke/worker_t2v.py"
