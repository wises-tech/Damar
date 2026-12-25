# Install TripoSR worker environment on D and print the env to set for Core.
# Run manually on a machine with Python 3.10+ and git. GPU about 6 GB VRAM,
# or CPU mode with DAMAR_3D_TRIPOSR_ALLOW_CPU=1 (slow).
param([string]$Root = "D:\Damar3D\triposr")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Root | Out-Null
if (-not (Test-Path "$Root\TripoSR")) {
    git clone https://github.com/VAST-AI-Research/TripoSR.git "$Root\TripoSR"
}
python -m venv "$Root\venv"
& "$Root\venv\Scripts\python.exe" -m pip install --upgrade pip
& "$Root\venv\Scripts\python.exe" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
& "$Root\venv\Scripts\python.exe" -m pip install -r "$Root\TripoSR\requirements.txt"
Write-Host "Set for Damar Core process:"
Write-Host "  DAMAR_3D_PYTHON=$Root\venv\Scripts\python.exe"
Write-Host "  DAMAR_3D_TRIPOSR_CMD=<repo>\rust\tools\wises-3d\worker_triposr.py"
Write-Host "  PYTHONPATH=$Root\TripoSR"
Write-Host "CPU only machine also: DAMAR_3D_TRIPOSR_ALLOW_CPU=1"
