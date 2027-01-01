# Damar restart-core helper (skill restart-core).
# Waits until Core is idle, calls the built-in lifecycle restart endpoint,
# then verifies the new PID is READY. Never kills any process itself:
# Core exits on its own after the endpoint accepts, and the endpoint's
# supervisor relaunches it through the Limited DamarAutoStart task.
$ErrorActionPreference = 'Stop'
$dataDir = Join-Path $env:APPDATA 'Damar'
$resultPath = Join-Path $dataDir 'restart-core-result.json'
$base = 'http://127.0.0.1:29623'

function Write-Result($obj) {
    $obj | ConvertTo-Json -Depth 5 | Set-Content -Path $resultPath -Encoding UTF8
}

try {
    $tokens = Get-Content (Join-Path $dataDir 'core-tokens.json') -Raw | ConvertFrom-Json
    $headers = @{ Authorization = "Bearer $($tokens.owner)" }

    function Get-Lifecycle {
        (Invoke-RestMethod -Uri "$base/api/r9/lifecycle" -Headers $headers -TimeoutSec 5).data
    }

    $before = Get-Lifecycle
    $oldPid = [int]$before.pid

    # Drain: wait for the requesting turn (and any other work) to finish.
    # The endpoint also refuses while work is outstanding; this wait is what
    # makes the restart graceful instead of a mid-turn kill.
    $deadline = (Get-Date).AddMinutes(15)
    $idle = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        try { $lc = Get-Lifecycle } catch { continue }
        $o = $lc.outstanding
        if ([int]$o.activeTurns -eq 0 -and [int]$o.activePandawaRuns -eq 0 -and [int]$o.pendingPermissions -eq 0) {
            $idle = $true
            break
        }
    }
    if (-not $idle) {
        Write-Result @{ ok = $false; reason = 'TIMEOUT_WAITING_IDLE'; oldPid = $oldPid; outstanding = $lc.outstanding; at = (Get-Date).ToString('o') }
        exit 1
    }

    $resp = Invoke-RestMethod -Uri "$base/api/r9/lifecycle/restart" -Method Post -Headers $headers `
        -ContentType 'application/json' -Body '{}' -TimeoutSec 10
    if (-not $resp.data.restarting) { throw 'CORE_RESTART_NOT_ACCEPTED' }

    # Verify: lifecycle answers again with a different PID and READY.
    $deadline = (Get-Date).AddMinutes(3)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        try { $lc = Get-Lifecycle } catch { continue }
        if ([int]$lc.pid -ne $oldPid -and $lc.lifecycle -eq 'READY') {
            Write-Result @{ ok = $true; oldPid = $oldPid; newPid = [int]$lc.pid; lifecycle = $lc.lifecycle; startedAt = $lc.startedAt; at = (Get-Date).ToString('o') }
            exit 0
        }
    }
    Write-Result @{ ok = $false; reason = 'VERIFY_TIMEOUT'; oldPid = $oldPid; at = (Get-Date).ToString('o') }
    exit 1
} catch {
    Write-Result @{ ok = $false; reason = $_.Exception.Message; at = (Get-Date).ToString('o') }
    exit 1
}
