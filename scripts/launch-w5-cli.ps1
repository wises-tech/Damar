# DINONAKTIFKAN 2026-12-31: surface prototype lama memakai suara OS.
# Suara Damar satu jalur Rust Core Supertonic. Pakai Presence Damar live.
throw 'Surface prototype lama dinonaktifkan: suara OS dilarang, pakai Presence Damar (Rust Core Supertonic).'
param(
    [string[]]$CliArguments = @()
)
$ErrorActionPreference = 'Stop'
$Port = 2906
$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $root 'ui-prototypes\w5\cli_damar\damar.py'
$cwd = Join-Path $root 'ui-prototypes\w5\cli_damar'
$profile = Join-Path $root 'integration-runtime\cli-profile'
if (!(Test-Path -LiteralPath $entry -PathType Leaf)) { throw 'Copied W5 Python CLI entrypoint is missing.' }
if (!(Test-Path -LiteralPath $profile -PathType Container)) { New-Item -ItemType Directory -Path $profile | Out-Null }
$python = Get-Command py -ErrorAction SilentlyContinue
if (!$python) { $python = Get-Command python -ErrorAction SilentlyContinue }
if (!$python) { throw 'Python is required for the W5 CLI prototype.' }

$names = @('USERPROFILE','HOME','DAMAR_R9R2_PORT','DAMAR_OFFLINE_PREVIEW_URL','DAMAR_UI_PREVIEW_READ_ONLY','DAMAR_OFFLINE_PREVIEW_KEY','DAMAR_BASE_URL','DAMAR_API_KEY','NINEROUTER_API_KEY','DAMAR_TOKEN')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$previousLocation = Get-Location
try {
    $env:USERPROFILE = $profile
    $env:HOME = $profile
    $env:DAMAR_R9R2_PORT = [string]$Port
    $env:DAMAR_OFFLINE_PREVIEW_URL = "http://127.0.0.1:$Port/__offline-cli/v1"
    $env:DAMAR_BASE_URL = $env:DAMAR_OFFLINE_PREVIEW_URL
    $env:DAMAR_UI_PREVIEW_READ_ONLY = '1'
    $env:DAMAR_OFFLINE_PREVIEW_KEY = 'r9r3-offline-preview-only'
    Remove-Item Env:DAMAR_API_KEY, Env:NINEROUTER_API_KEY, Env:DAMAR_TOKEN -ErrorAction SilentlyContinue
    Set-Location -LiteralPath $cwd
    if ($python.Name -eq 'py.exe') { & $python.Source -3 -X utf8 $entry --offline-preview @CliArguments }
    else { & $python.Source -X utf8 $entry --offline-preview @CliArguments }
    if ($LASTEXITCODE -ne 0) { throw "W5 offline CLI exited with code $LASTEXITCODE" }
} finally {
    Set-Location -LiteralPath $previousLocation
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
