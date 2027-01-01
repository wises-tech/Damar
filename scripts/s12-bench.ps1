# S12 E2E benchmark harness.
#
# Launches disposable fixture windows for Notepad, Paint, Explorer and the
# browser (Chrome when installed, otherwise Edge) whose titles contain
# DAMAR-S12-FIXTURE, then runs the ignored Rust test `live_s12_inventory`
# which inventories each window's UIA tree through `simbion/wire.rs` and writes
# the per-app metrics to artifacts/s12-bench/report.json.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\s12-bench.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\s12-bench.ps1 -Apps notepad,explorer
#   powershell -ExecutionPolicy Bypass -File scripts\s12-bench.ps1 -Browser edge
#   powershell -ExecutionPolicy Bypass -File scripts\s12-bench.ps1 -NoCleanup
param(
    [string]$OutDir = "",
    [string]$Apps = "notepad,mspaint,explorer,browser",
    [string]$Browser = "auto",
    [int]$WindowTimeoutSec = 30,
    [switch]$NoCleanup
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutDir) { $OutDir = Join-Path $root "artifacts\s12-bench" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$fixture = Join-Path $env:TEMP ("DAMAR-S12-FIXTURE-" + $stamp)
New-Item -ItemType Directory -Force -Path $fixture | Out-Null
$fixtureFolder = Join-Path $fixture "DAMAR-S12-FIXTURE"
New-Item -ItemType Directory -Force -Path $fixtureFolder | Out-Null
$txtPath = Join-Path $fixture "DAMAR-S12-FIXTURE.txt"
Set-Content -Path $txtPath -Encoding UTF8 -Value "DAMAR-S12-FIXTURE`r`nS12 benchmark fixture - safe to delete."
$htmlPath = Join-Path $fixture "DAMAR-S12-FIXTURE.html"
Set-Content -Path $htmlPath -Encoding UTF8 -Value @"
<!doctype html>
<html><head><meta charset="utf-8"><title>DAMAR-S12-FIXTURE</title></head>
<body><h1>DAMAR-S12-FIXTURE</h1><p>S12 benchmark page.</p>
<button id="btn">Tombol Uji</button><input id="inp" value="DAMAR-S12-FIXTURE"></body></html>
"@
# Minimal 32x32 24-bit BMP so Paint opens a real image without extra deps.
$bmpPath = Join-Path $fixture "DAMAR-S12-FIXTURE.bmp"
try {
    $w = 32; $h = 32
    $rowSize = [int]([Math]::Ceiling($w * 3 / 4) * 4)
    $pixelBytes = $rowSize * $h
    $fs = [System.IO.File]::Open($bmpPath, 'Create')
    $bw = New-Object System.IO.BinaryWriter($fs)
    $bw.Write([byte]0x42); $bw.Write([byte]0x4D)
    $bw.Write([int](54 + $pixelBytes)); $bw.Write([int]0); $bw.Write([int]54)
    $bw.Write([int]40); $bw.Write([int]$w); $bw.Write([int]$h)
    $bw.Write([int16]1); $bw.Write([int16]24)
    $bw.Write([int]0); $bw.Write([int]$pixelBytes)
    $bw.Write([int]2835); $bw.Write([int]2835)
    $bw.Write([int]0); $bw.Write([int]0)
    for ($y = 0; $y -lt $h; $y++) {
        for ($x = 0; $x -lt $rowSize; $x++) { $bw.Write([byte](($x + $y) % 256)) }
    }
    $bw.Close(); $fs.Close()
} catch {
    Write-Warning ("bmp fixture failed: " + $_.Exception.Message)
}

$win32 = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public class S12Win {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    public static List<string> Find(string part) {
        var list = new List<string>();
        EnumWindows((h, l) => {
            var s = new StringBuilder(512);
            GetWindowText(h, s, 512);
            if (IsWindowVisible(h) && s.ToString().Contains(part)) {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                list.Add(h.ToInt64().ToString("x") + "|" + pid + "|" + s.ToString());
            }
            return true;
        }, IntPtr.Zero);
        return list;
    }
    public static int CloseAll(string part) {
        int n = 0;
        foreach (var entry in Find(part)) {
            string hex = entry.Split('|')[0];
            IntPtr h = (IntPtr)Convert.ToInt64(hex, 16);
            PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);
            n++;
        }
        return n;
    }
}
"@
try { Add-Type -TypeDefinition $win32 -ErrorAction Stop } catch { }

function Find-FixtureWindow([string]$proc) {
    $deadline = (Get-Date).AddSeconds($WindowTimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            foreach ($item in [S12Win]::Find("DAMAR-S12-FIXTURE")) {
                $parts = $item.Split('|')
                $p = Get-Process -Id ([int]$parts[1]) -ErrorAction SilentlyContinue
                if ($p -and $p.ProcessName -ieq $proc) {
                    return @{ hwnd = $parts[0]; pid = $parts[1]; title = $parts[2] }
                }
            }
        } catch { }
        Start-Sleep -Milliseconds 300
    }
    return $null
}

# Resolve browser executable: Chrome when present, otherwise Edge.
$chromeCandidates = @(
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$edgeCandidates = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
)
function First-Existing([string[]]$paths) {
    foreach ($p in $paths) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
    return $null
}
$chromeExe = First-Existing $chromeCandidates
$edgeExe = First-Existing $edgeCandidates
$browserExe = $null
$browserProc = $null
$browserLabel = $null
$browserFallback = $false
if ($Browser -eq "chrome") {
    $browserExe = $chromeExe; $browserProc = "chrome"; $browserLabel = "chrome"
} elseif ($Browser -eq "edge") {
    $browserExe = $edgeExe; $browserProc = "msedge"; $browserLabel = "edge"
} else {
    if ($chromeExe) {
        $browserExe = $chromeExe; $browserProc = "chrome"; $browserLabel = "chrome"
    } elseif ($edgeExe) {
        $browserExe = $edgeExe; $browserProc = "msedge"; $browserLabel = "edge"
        $browserFallback = $true
    }
}

$wanted = $Apps.Split(',') | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ }
$specs = New-Object System.Collections.Generic.List[string]
$launch = [ordered]@{}
$browserProfile = Join-Path $fixture "browser-profile"
$browserUrl = ([System.Uri]$htmlPath).AbsoluteUri

function Launch-App([string]$app) {
    switch ($app) {
        "notepad" {
            Start-Process notepad.exe -ArgumentList ('"' + $txtPath + '"') | Out-Null
            $specs.Add("notepad=notepad")
            $launch["notepad"] = @{ process = "notepad"; requested = $null }
        }
        "mspaint" {
            Start-Process mspaint.exe -ArgumentList ('"' + $bmpPath + '"') | Out-Null
            $specs.Add("mspaint=mspaint")
            $launch["mspaint"] = @{ process = "mspaint"; requested = $null }
        }
        "paint" {
            Start-Process mspaint.exe -ArgumentList ('"' + $bmpPath + '"') | Out-Null
            $specs.Add("mspaint=mspaint")
            $launch["mspaint"] = @{ process = "mspaint"; requested = $null }
        }
        "explorer" {
            Start-Process explorer.exe -ArgumentList ('"' + $fixtureFolder + '"') | Out-Null
            $specs.Add("explorer=explorer")
            $launch["explorer"] = @{ process = "explorer"; requested = $null }
        }
        "browser" {
            if (-not $browserExe) {
                Write-Warning "no chrome/edge executable found; browser fixture skipped"
                return
            }
            if (-not (Test-Path -LiteralPath $browserProfile)) {
                New-Item -ItemType Directory -Force -Path $browserProfile | Out-Null
            }
            $bargs = @(
                "--user-data-dir=$browserProfile",
                "--no-first-run", "--no-default-browser-check", "--disable-sync",
                "--window-size=1100,800", "--new-window", $browserUrl
            )
            Start-Process $browserExe -ArgumentList $bargs | Out-Null
            $specs.Add("$browserLabel=$browserProc")
            $launch[$browserLabel] = @{ process = $browserProc; requested = "chrome"; fallback = $browserFallback }
        }
        default { Write-Warning "unknown app fixture: $app" }
    }
}

$t0 = Get-Date
foreach ($app in $wanted) {
    try { Launch-App $app } catch { Write-Warning ("launch " + $app + " failed: " + $_.Exception.Message) }
}

# Wait for each requested process window carrying the marker.
$waitMs = [ordered]@{}
foreach ($key in $launch.Keys) {
    $proc = $launch[$key].process
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $win = Find-FixtureWindow $proc
    $sw.Stop()
    $waitMs[$key] = @{
        process = $proc
        found = [bool]$win
        wait_ms = [int]$sw.ElapsedMilliseconds
        window_title = if ($win) { $win.title } else { "" }
    }
}

$reportPath = Join-Path $OutDir "report.json"
$logPath = Join-Path $OutDir "cargo-test.log"
if (Test-Path -LiteralPath $reportPath) { Remove-Item -LiteralPath $reportPath -Force }

$env:DAMAR_S12_APPS = ($specs -join ",")
$env:DAMAR_S12_REPORT = $reportPath
Remove-Item Env:DAMAR_S12_CHILD -ErrorAction SilentlyContinue

$cargoArgs = @(
    "+stable-x86_64-pc-windows-msvc", "test",
    "--manifest-path", (Join-Path $root "rust\Cargo.toml"),
    "-p", "damar-core", "--target", "x86_64-pc-windows-msvc",
    "--lib", "live_s12_inventory",
    "--", "--ignored", "--nocapture"
)
$cargoStarted = Get-Date
$savedErrorPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& cargo @cargoArgs 2>&1 | Tee-Object -FilePath $logPath | ForEach-Object { Write-Host $_ }
$cargoExit = $LASTEXITCODE
$ErrorActionPreference = $savedErrorPref
$cargoElapsed = [int]((Get-Date) - $cargoStarted).TotalMilliseconds

# Merge harness metadata into the report produced by the Rust test.
$final = $null
if (Test-Path -LiteralPath $reportPath) {
    try { $final = Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json } catch { $final = $null }
}
if (-not $final) {
    $final = [pscustomobject]@{
        schema = 1; kind = "s12-bench"; ok = $false; results = @(); failed = @("RUST_TEST_NO_REPORT")
    }
}
$harness = [pscustomobject]@{
    script = "scripts/s12-bench.ps1"
    stamp = $stamp
    fixture_root = $fixture
    apps_arg = $Apps
    browser_requested = $Browser
    browser_used = if ($browserLabel) { $browserLabel } else { $null }
    browser_fallback = $browserFallback
    window_wait = $waitMs
    cargo_exit = $cargoExit
    cargo_elapsed_ms = $cargoElapsed
    cargo_cmd = ("cargo " + ($cargoArgs -join " "))
    log = $logPath
    started = $t0.ToString("o")
    finished = (Get-Date).ToString("o")
    cleanup = (-not $NoCleanup)
}
$final | Add-Member -NotePropertyName harness -NotePropertyValue $harness -Force
$finalJson = $final | ConvertTo-Json -Depth 12
[System.IO.File]::WriteAllText($reportPath, $finalJson, (New-Object System.Text.UTF8Encoding($false)))

if (-not $NoCleanup) {
    try { [S12Win]::CloseAll("DAMAR-S12-FIXTURE") | Out-Null } catch { }
    Start-Sleep -Milliseconds 1200
    # Kill only browser processes using the disposable profile directory.
    try {
        Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($browserProfile) } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    } catch { }
    Start-Sleep -Milliseconds 500
    try { Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue } catch { }
}

Write-Host ""
Write-Host ("S12 report: " + $reportPath)
Write-Host ("S12 cargo_exit: " + $cargoExit)
if ($final.ok -eq $true -and $cargoExit -eq 0) {
    Write-Host "S12 RESULT: PASS"
    exit 0
} else {
    Write-Host "S12 RESULT: FAIL"
    exit 1
}
