# Proves final-verification.ps1 is fail-closed: a clean subset must exit 3 (PARTIAL_PASS, never 0) and every injected
# fault must exit 1 with overall FAIL. Usage: powershell -File scripts\verify-harness-selftest.ps1 -Out <new dir>
param([Parameter(Mandatory=$true)][string]$Out)
$ErrorActionPreference='Stop'
$Out=[IO.Path]::GetFullPath($Out); if(Test-Path $Out){ throw 'OUT_EXISTS' }; New-Item -ItemType Directory $Out | Out-Null
$wrapper=Join-Path $PSScriptRoot 'final-verification.ps1'
$cases=@(@{case='clean';fault='none';expect=3;overall='PARTIAL_PASS'}) + (@('exit','passfalse','missing','malformed','timeout','noexitcode','buildchange') | ForEach-Object { @{case=$_;fault=$_;expect=1;overall='FAIL'} })
$rows=foreach($c in $cases){
  $dir=Join-Path $Out $c.case
  & powershell -NoProfile -ExecutionPolicy Bypass -File $wrapper -Out $dir -Only route-matrix -StepTimeoutSec 20 -InjectFault $c.fault *> "$dir.log"
  $code=$LASTEXITCODE; $summary=$null; try { $summary=Get-Content "$dir\FINAL_RUN_SUMMARY.json" -Raw | ConvertFrom-Json } catch {}
  $ok=($code -eq $c.expect -and $summary.overall -eq $c.overall)
  [ordered]@{case=$c.case;expectedExit=$c.expect;actualExit=$code;expectedOverall=$c.overall;overall=$summary.overall;reason=$summary.steps.'route-matrix'.reason;pass=$ok}
}
$rows=@($rows)
foreach($r in $rows){ "$($r.case) expected=$($r.expectedExit) actual=$($r.actualExit) overall=$($r.overall) $(if($r.pass){'OK'}else{'WRONG'}) $($r.reason)" }
$pass=(@($rows | Where-Object { -not $_.pass }).Count -eq 0 -and $rows.Count -eq $cases.Count)
[ordered]@{wrapper=$wrapper;cases=$rows;pass=$pass} | ConvertTo-Json -Depth 4 | Set-Content "$Out\HARNESS_SELFTEST.json" -Encoding utf8
if($pass){ exit 0 }; exit 1
