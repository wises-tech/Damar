# DINONAKTIFKAN 2026-12-31: surface prototype lama memakai suara OS.
# Suara Damar satu jalur Rust Core Supertonic. Pakai Presence Damar live.
throw 'Surface prototype lama dinonaktifkan: suara OS dilarang, pakai Presence Damar (Rust Core Supertonic).'
$ErrorActionPreference = 'Stop'
$Port = 2906
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'ui-prototypes\w5'
$electron = 'C:\Workspace\uix-w5-visual-prototype\node_modules\electron\dist\electron.exe'
$profile = Join-Path $root 'integration-runtime\idle-electron-profile'
$statusUrl = "http://127.0.0.1:$Port/__r9r2/runtime-status"
if (!(Test-Path -LiteralPath $electron -PathType Leaf)) { throw 'Electron 30 preview binary is missing; no package install was attempted.' }
try { $status = Invoke-RestMethod -Uri $statusUrl -TimeoutSec 2 -Method Get } catch { throw "R9R3 loopback preview is not running at $statusUrl" }
if ($status.runId -ne 'DAMAR_R9R3_CANONICAL_INTEGRATION_20261111' -or $status.simulated -ne $true -or $status.shadow -ne $true) { throw 'Preview runtime provenance check failed.' }
if (!(Test-Path -LiteralPath $profile)) { New-Item -ItemType Directory -Path $profile | Out-Null }
$names = @('USERPROFILE','HOME','DAMAR_R9R2_PORT','DAMAR_UI_RUNTIME_URL','DAMAR_UI_OFFLINE_PREVIEW','DAMAR_OFFLINE_PREVIEW_URL','DAMAR_OFFLINE_PREVIEW_KEY','DAMAR_BASE_URL','DAMAR_TOKEN','DAMAR_API_KEY','NINEROUTER_API_KEY')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
    $env:USERPROFILE = $profile
    $env:HOME = $profile
    $env:DAMAR_R9R2_PORT = [string]$Port
    $env:DAMAR_UI_RUNTIME_URL = "http://127.0.0.1:$Port"
    $env:DAMAR_UI_OFFLINE_PREVIEW = '1'
    $env:DAMAR_OFFLINE_PREVIEW_URL = "http://127.0.0.1:$Port/__offline-cli/v1"
    $env:DAMAR_OFFLINE_PREVIEW_KEY = 'r9r3-offline-preview-only'
    Remove-Item Env:DAMAR_TOKEN, Env:DAMAR_API_KEY, Env:NINEROUTER_API_KEY -ErrorAction SilentlyContinue
    $process = Start-Process -FilePath $electron -ArgumentList @($app, "--user-data-dir=$profile") -PassThru -WindowStyle Normal
    "Idle Presence preview PID=$($process.Id); runtime=$statusUrl"
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
