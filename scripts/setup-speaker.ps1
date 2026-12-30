# Optional local speaker checks for Presence. No recording or account needed.
$ErrorActionPreference = 'Stop'
$voice = Join-Path $PSScriptRoot '..\data\voice'
$python = Join-Path $voice 'pyenv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python)) { throw 'Jalankan scripts\voice-setup.ps1 terlebih dahulu.' }
$models = Join-Path $voice 'models'
$cache = Join-Path $voice 'dl'
New-Item -ItemType Directory -Force -Path $models, $cache | Out-Null
$release = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'

function Test-SpeakerAsset($Path, $Digest) {
    (Test-Path -LiteralPath $Path -PathType Leaf) -and ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Digest)
}
function Install-SpeakerAsset($Uri, $Path, $Digest) {
    if (Test-SpeakerAsset $Path $Digest) { return }
    curl.exe -L --fail --retry 3 -o "$Path.part" $Uri
    if ($LASTEXITCODE -ne 0 -or -not (Test-SpeakerAsset "$Path.part" $Digest)) {
        throw "Gagal memverifikasi unduhan $Uri"
    }
    Move-Item -Force -LiteralPath "$Path.part" -Destination $Path
}
$name = '3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx'
Install-SpeakerAsset "$release/speaker-recongition-models/$name" "$models\$name" 'c4947caf150b8502fdd75bbe4089b971ab1ec42e90ee3ba547faca2cde44d9ee'
$seg = 'sherpa-onnx-pyannote-segmentation-3-0'
$target = Join-Path $models 'pyannote-segmentation-3.onnx'
$sha = '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079'
if (-not (Test-SpeakerAsset $target $sha)) {
    $archive = Join-Path $cache "$seg.tar.bz2"
    Install-SpeakerAsset "$release/speaker-segmentation-models/$seg.tar.bz2" $archive '24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488'
    tar.exe -xf $archive -C $cache "$seg/model.onnx"
    if ($LASTEXITCODE -ne 0 -or -not (Test-SpeakerAsset "$cache\$seg\model.onnx" $sha)) {
        throw 'Model segmentasi gagal diverifikasi.'
    }
    Copy-Item -LiteralPath "$cache\$seg\model.onnx" -Destination $target -Force
}
& $python -m pip install --disable-pip-version-check --only-binary=:all: sherpa-onnx==2.0.4
if ($LASTEXITCODE -ne 0) { throw 'Instalasi sherpa-onnx gagal.' }
