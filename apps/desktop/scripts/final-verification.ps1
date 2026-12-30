# Final verification on one frozen build, FAIL-CLOSED.
# Usage: powershell -File scripts\final-verification.ps1 -Out <new evidence dir> [-Only <step,...>] [-StepTimeoutSec 900]
# Exit codes: 0 = every mandatory step ran, exited 0 AND its artifact validated, build unchanged (FULL_PASS)
#             1 = any failure, timeout, missing/invalid artifact, missing exit code, build change or injected fault (FAIL)
#             3 = -Only subset all passed (PARTIAL_PASS; never a full verification result)
# -InjectFault exists only for scripts\verify-harness-selftest.ps1: it replaces the selected step with a known-bad step
# and can never produce exit 0.
param([Parameter(Mandatory=$true)][string]$Out,[string[]]$Only,[int]$StepTimeoutSec=900,
      [ValidateSet('none','exit','passfalse','missing','malformed','timeout','noexitcode','buildchange')][string]$InjectFault='none')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent; $node=Join-Path $root 'inherited-v53\node.exe'; $py=(Get-Command python).Source
# Probes refuse relative paths (INVALID_PROBE_ARGUMENTS / DAMAR_EVIDENCE_DIR_REQUIRED); always pass an absolute run directory.
$Out=[IO.Path]::GetFullPath($Out)
if(Test-Path $Out){ throw 'OUT_EXISTS' }; New-Item -ItemType Directory $Out | Out-Null
function SourceHash { $f=Get-ChildItem "$root\src","$root\tests","$root\scripts","$root\docs","$root\python-vendor","$root\prototype-w5-cli" -Recurse -File | Where-Object { $_.FullName -notmatch '__pycache__' } | Sort-Object FullName; $f+=Get-Item "$root\damar.cmd","$root\RUN_DAMAR_CLI.ps1","$root\START_DAMAR_CORE.ps1","$root\core-snapshot\SNAPSHOT_MANIFEST.json"; $rows=$f | ForEach-Object { "{0}|{1}|{2}" -f $_.FullName.Substring($root.Length+1).Replace('\','/'),$_.Length,(Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() }; [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes(($rows -join "`n")))).Replace('-','').ToLower() }

# ---- artifact validators: return $null when valid, otherwise the reason ----
function ReadText($p){ if(-not (Test-Path $p)){ return $null }; $b=[IO.File]::ReadAllBytes($p); if($b.Length -ge 2 -and $b[0] -eq 0xFF -and $b[1] -eq 0xFE){ [Text.Encoding]::Unicode.GetString($b,2,$b.Length-2) } else { [Text.Encoding]::UTF8.GetString($b).TrimStart([char]0xFEFF) } }
function ReadJson($p){ $t=ReadText $p; if($null -eq $t){ throw "MISSING $p" }; try { $t | ConvertFrom-Json } catch { throw "MALFORMED $p" } }
function JsonPass($p){ $d=ReadJson $p; if($d.pass -ne $true){ "PASS_NOT_TRUE $p" } }
function JsonlResult($p){ $t=ReadText $p; if($null -eq $t){ return "MISSING $p" }; $l=@($t -split "`r?`n" | Where-Object { $_.Trim() }); if(-not $l.Count){ return "EMPTY $p" }; try { $d=$l[-1] | ConvertFrom-Json } catch { return "MALFORMED $p" }; if($d.step -ne 'RESULT' -or $d.pass -ne $true){ "RESULT_NOT_PASS $p" } }
function LastLinePass($p){ $t=ReadText $p; if($null -eq $t){ return "MISSING $p" }; $l=@($t -split "`r?`n" | Where-Object { $_.Trim() }); if(-not $l.Count){ return "EMPTY $p" }; try { $d=$l[-1] | ConvertFrom-Json } catch { return "MALFORMED $p" }
  if($d.pass -eq $true -or $d.status -eq 'PASS_SCOPED'){ return $null }; "NOT_PASS $p" }
function Tap($p){ $t=ReadText $p; if($null -eq $t){ return "MISSING $p" }; $n=@{}; foreach($k in 'tests','pass','fail','cancelled','skipped','todo'){ $m=[regex]::Match($t,"(?m)^# $k (\d+)"); if(-not $m.Success){ return "TAP_SUMMARY_MISSING_$k" }; $n[$k]=[int]$m.Groups[1].Value }
  if($n.tests -lt 1 -or $n.pass -ne $n.tests -or $n.fail -or $n.cancelled -or $n.skipped -or $n.todo){ return "TAP tests=$($n.tests) pass=$($n.pass) fail=$($n.fail) cancelled=$($n.cancelled) skipped=$($n.skipped) todo=$($n.todo)" } }
function Latency($dir){ $d=ReadJson "$dir\result.json"; if($d.timedOut -ne $false -or $d.callbackExit -ne 0 -or $d.childExit.code -ne 0 -or -not ($d.ack.n -ge 1)){ "LATENCY_INVALID $dir" } }
# Native visible probes deliberately report pass=false (visual inspection is a human gate); the scoped functional result must hold.
function NativeProbe($dir){ $d=ReadJson "$dir\result.json"; if($d.scopedFunctionalPass -ne $true -or $d.launcherExitCode -ne 0 -or @($d.errors).Count){ return "NATIVE_SCOPED_FAIL $dir" }; $bad=@($d.checks.PSObject.Properties | Where-Object { $_.Value -ne $true } | ForEach-Object Name); if($bad.Count){ "NATIVE_CHECKS_FAILED $($bad -join ',')" } }

# ---- mandatory step table: name, body (run in an isolated job), validator ----
$steps=[Collections.Generic.List[object]]::new()
function Add($name,[string]$body,[scriptblock]$check){ $steps.Add([pscustomobject]@{name=$name;body=$body;check=$check}) }
Add 'unit' '& $node --test --test-reporter=tap (Get-ChildItem "$root\tests" -Filter *.test.cjs).FullName > "$Out\FINAL_REGRESSION.tap"' { Tap "$Out\FINAL_REGRESSION.tap" }
Add 'core-host-http' '& $node tests\core-host-http.cjs "$Out\AUTHENTICATED_HTTP_EVIDENCE.jsonl"' { JsonlResult "$Out\AUTHENTICATED_HTTP_EVIDENCE.jsonl" }
Add 'route-matrix' '& $node tests\core-route-matrix.cjs "$Out\CORE_ACTIVE_ROUTE_MATRIX.json"' { JsonPass "$Out\CORE_ACTIVE_ROUTE_MATRIX.json" }
Add 'provider-config' '& $node tests\core-provider-config.cjs "$Out\PROVIDER_CONFIG_EVIDENCE.jsonl"' { JsonlResult "$Out\PROVIDER_CONFIG_EVIDENCE.jsonl" }
Add 'provider-key-remember' '& $node tests\core-key-remember.cjs "$Out\PROVIDER_KEY_REMEMBER.jsonl"' { JsonlResult "$Out\PROVIDER_KEY_REMEMBER.jsonl" }
Add 'turn-transport' '& $node tests\turn-transport-e2e.cjs "$Out\TURN_TRANSPORT_E2E.jsonl"' { JsonlResult "$Out\TURN_TRANSPORT_E2E.jsonl" }
Add 'model-persistence' '& $node tests\conpty-model-persistence.cjs "$Out\CONPTY_MODEL_PERSISTENCE.json"' { JsonPass "$Out\CONPTY_MODEL_PERSISTENCE.json" }
Add 'pandawa-usage' '& $node tests\core-pandawa-usage.cjs "$Out\PANDAWA_USAGE_EVIDENCE.jsonl"' { JsonlResult "$Out\PANDAWA_USAGE_EVIDENCE.jsonl" }
Add 'crash-concurrency' '& $node tests\core-crash-concurrency.cjs "$Out\CRASH_CONCURRENCY_30.jsonl" 30' { JsonlResult "$Out\CRASH_CONCURRENCY_30.jsonl" }
Add 'conpty-catalog-session' '& $node tests\conpty-core-catalog-live.cjs "$Out\CONPTY_CLI_SESSION.json"' { JsonPass "$Out\CONPTY_CLI_SESSION.json" }
Add 'conpty-catalog-nosession' '& $node tests\conpty-core-catalog-live.cjs "$Out\CONPTY_CLI_NOSESSION.json" --no-session' { JsonPass "$Out\CONPTY_CLI_NOSESSION.json" }
Add 'hud-journeys' '& $node tests\conpty-hud-journeys.cjs "$Out\CONPTY_HUD_JOURNEYS.json"' { JsonPass "$Out\CONPTY_HUD_JOURNEYS.json" }
Add 'hud06-subagent' '& $node tests\conpty-subagent-hud.cjs "$Out\CONPTY_HUD06_SUBAGENT.json"' { JsonPass "$Out\CONPTY_HUD06_SUBAGENT.json" }
Add 'subagent-race' '& $node tests\conpty-subagent-race.cjs "$Out\CONPTY_SUBAGENT_RACE_30.json" 30' { JsonPass "$Out\CONPTY_SUBAGENT_RACE_30.json" }
Add 'process-tree' '& $node tests\conpty-process-tree.cjs "$Out\PROCESS_TREE_CLEANUP.json"' { JsonPass "$Out\PROCESS_TREE_CLEANUP.json" }
Add 'session-journey' '& $node tests\conpty-session-journey.cjs "$Out\CONPTY_SESSION_JOURNEY.json"' { JsonPass "$Out\CONPTY_SESSION_JOURNEY.json" }
foreach($sc in 'cooperative','blocked-single','blocked-double','ctrl-c','loaded-resize','escape-storm'){ Add "latency-$sc" "& `$node tests\w5-running-interrupt.cjs `"`$Out\latency\$sc`" $sc" ([scriptblock]::Create("Latency `"`$Out\latency\$sc`"")) }
Add 'approval-flow' '& $node tests\continuation-interactive-service.cjs --w5 > "$Out\NATIVE_W5_SERVICE_APPROVAL_FLOW.txt"' { LastLinePass "$Out\NATIVE_W5_SERVICE_APPROVAL_FLOW.txt" }
foreach($t in 'service-real','authority-real','revise-real','continuation-recovery','continuation-runtime-change','core-capability-probe'){ Add "real-$t" "& `$node tests\$t.cjs > `"`$Out\REAL_$t.txt`"" ([scriptblock]::Create("LastLinePass `"`$Out\REAL_$t.txt`"")) }
Add 'real-intent-concurrency' '$env:DAMAR_EVIDENCE_DIR="$Out\isolated-harness"; & $node tests\intent-concurrency.cjs' { JsonPass "$Out\isolated-harness\intent-concurrency.json" }
$visible={ param($probe,$dir,$host_,$title,$wait) if($host_ -eq 'wt'){ Start-Process wt.exe -ArgumentList "-w new `"$py`" -B `"$root\tests\$probe`" `"$dir`" $title" | Out-Null } else { Start-Process "$env:SystemRoot\System32\conhost.exe" -ArgumentList "`"$py`" -B `"$root\tests\$probe`" `"$dir`" $title" | Out-Null }
  for($i=0;$i -lt $wait -and -not (Test-Path "$dir\result.json");$i++){ Start-Sleep 1 }; if(Test-Path "$dir\result.json"){ $global:LASTEXITCODE=0 } else { $global:LASTEXITCODE=124 } }
Add 'native-conhost' '& ([scriptblock]::Create($visible)) visible-console-probe.py "$Out\native-conhost" conhost DAMAR-FINAL-CONHOST 60' { NativeProbe "$Out\native-conhost" }
Add 'native-wt' '& ([scriptblock]::Create($visible)) visible-console-probe.py "$Out\native-wt" wt DAMAR-FINAL-WT 60' { NativeProbe "$Out\native-wt" }
Add 'mouse-conhost' '& ([scriptblock]::Create($visible)) visible-mouse-probe.py "$Out\mouse-conhost" conhost "" 150' { JsonPass "$Out\mouse-conhost\result.json" }
Add 'mouse-wt' '& ([scriptblock]::Create($visible)) visible-mouse-probe.py "$Out\mouse-wt" wt "" 150' { JsonPass "$Out\mouse-wt\result.json" }
# Settings Control Center (six-card form) against the real isolated Core, and the flame authority / glow / palette probe.
Add 'settings-conhost' '& ([scriptblock]::Create($visible)) visible-settings-probe.py "$Out\settings-conhost" conhost DAMAR-SETTINGS-CONHOST 300' { NativeProbe "$Out\settings-conhost" }
Add 'settings-wt' '& ([scriptblock]::Create($visible)) visible-settings-probe.py "$Out\settings-wt" wt DAMAR-SETTINGS-WT 300' { NativeProbe "$Out\settings-wt" }
Add 'flame-conhost' '& ([scriptblock]::Create($visible)) visible-flame-compare.py "$Out\flame-conhost" conhost DAMAR-FLAME-CONHOST 300' { NativeProbe "$Out\flame-conhost" }
Add 'flame-wt' '& ([scriptblock]::Create($visible)) visible-flame-compare.py "$Out\flame-wt" wt DAMAR-FLAME-WT 300' { NativeProbe "$Out\flame-wt" }
# Agent product experience: natural-language turns through Core, session isolation, the real CLI in ConPTY, and native
# recordings (MP4 + keyframes) of the complete workflows in Windows Terminal and conhost.
Add 'agent-turns' '& $node tests\agent-turns-e2e.cjs "$Out\AGENT_TURNS_E2E.jsonl"' { JsonlResult "$Out\AGENT_TURNS_E2E.jsonl" }
Add 'agent-gaps' '& $node tests\agent-gaps-e2e.cjs "$Out\AGENT_GAPS_E2E.jsonl"' { JsonlResult "$Out\AGENT_GAPS_E2E.jsonl" }
Add 'agent-isolation' '& $node tests\agent-session-isolation.cjs "$Out\AGENT_SESSION_ISOLATION.jsonl"' { JsonlResult "$Out\AGENT_SESSION_ISOLATION.jsonl" }
Add 'agent-journey' '& $node tests\conpty-agent-journey.cjs "$Out\CONPTY_AGENT_JOURNEY.json"' { JsonPass "$Out\CONPTY_AGENT_JOURNEY.json" }
Add 'recording-conhost' '& ([scriptblock]::Create($visible)) visible-agent-recording.py "$Out\recording-conhost" conhost DAMAR-REC-CONHOST 300' { NativeProbe "$Out\recording-conhost" }
Add 'recording-wt' '& ([scriptblock]::Create($visible)) visible-agent-recording.py "$Out\recording-wt" wt DAMAR-REC-WT 300' { NativeProbe "$Out\recording-wt" }

if($Only){ $Only=@($Only | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }  # -File passes "a,b" as one string
$selected=if($Only){ foreach($n in $Only){ if(-not ($steps | Where-Object name -eq $n)){ throw "UNKNOWN_STEP $n" } }; @($steps | Where-Object { $Only -contains $_.name }) } else { @($steps) }
if($InjectFault -ne 'none' -and $InjectFault -ne 'buildchange'){
  $s=$selected[0]; $art="$Out\INJECTED_FAULT_$($s.name).json"
  $s.body=switch($InjectFault){
    'exit'       { '& $node -e "process.exit(7)"' }
    'passfalse'  { "& `$node -e `"require('fs').writeFileSync(process.argv[1],JSON.stringify({pass:false,step:'RESULT',injected:true}))`" `"$art`"" }
    'missing'    { '& $node -e "0"' }
    'malformed'  { "& `$node -e `"require('fs').writeFileSync(process.argv[1],'{not json')`" `"$art`"" }
    'timeout'    { 'Start-Sleep 3600' }
    'noexitcode' { 'Write-Output "no native command ran"' } }
  if($InjectFault -in 'passfalse','malformed'){ $s.check=[scriptblock]::Create("JsonPass `"$art`"") } elseif($InjectFault -eq 'missing'){ $s.check=[scriptblock]::Create("JsonPass `"$Out\INJECTED_FAULT_MISSING.json`"") }
}

$before=SourceHash; $results=[ordered]@{}
foreach($s in $selected){
  $sw=[Diagnostics.Stopwatch]::StartNew(); $log="$Out\$($s.name).log"
  # Each step runs in its own job: a fresh $LASTEXITCODE (a stale code cannot leak in) and an enforceable timeout.
  $job=Start-Job -ScriptBlock { param($root,$Out,$node,$py,$visible,$body,$log)
    Set-Location $root; $global:LASTEXITCODE=$null
    try { & ([scriptblock]::Create($body)) *> $log } catch { "WRAPPER_STEP_EXCEPTION $($_.Exception.Message)" | Add-Content $log }
    if($null -eq $global:LASTEXITCODE){ 'NO_EXIT_CODE' } else { [string]$global:LASTEXITCODE } } -ArgumentList $root,$Out,$node,$py,$visible.ToString(),$s.body,$log
  if(Wait-Job $job -Timeout $StepTimeoutSec){ $code=@(Receive-Job $job)[-1]; $status=if($code -eq '0'){ 'EXIT_0' } elseif($code -eq 'NO_EXIT_CODE'){ 'NO_EXIT_CODE' } else { "EXIT_$code" } }
  else { Stop-Job $job; $status='TIMEOUT' }
  Remove-Job $job -Force
  $reason=$null
  if($status -eq 'EXIT_0'){ try { $reason=& $s.check } catch { $reason=$_.Exception.Message } } else { $reason=$status }
  $ok=($status -eq 'EXIT_0' -and -not $reason)
  $results[$s.name]=[ordered]@{status=$status;pass=$ok;reason=$reason;seconds=[int]$sw.Elapsed.TotalSeconds}
  "$($s.name) $(if($ok){'PASS'}else{'FAIL'}) status=$status s=$([int]$sw.Elapsed.TotalSeconds)$(if($reason){" reason=$reason"})"
}
$after=SourceHash; if($InjectFault -eq 'buildchange'){ $after='INJECTED_BUILD_CHANGE' }
$missing=@($selected | Where-Object { -not $results.Contains($_.name) } | ForEach-Object name)
$failed=@($results.Keys | Where-Object { -not $results[$_].pass })
$complete=(-not $Only) -and $results.Count -eq $steps.Count
$overall=if($InjectFault -ne 'none' -or $failed.Count -or $missing.Count -or $before -ne $after){ 'FAIL' } elseif($complete){ 'FULL_PASS' } else { 'PARTIAL_PASS' }
[ordered]@{overall=$overall;complete=$complete;mandatorySteps=$steps.Count;ran=$results.Count;failed=$failed;missing=$missing;injectedFault=$InjectFault;stepTimeoutSec=$StepTimeoutSec;
  buildBefore=$before;buildAfter=$after;unchanged=($before -eq $after);steps=$results} | ConvertTo-Json -Depth 6 | Set-Content "$Out\FINAL_RUN_SUMMARY.json" -Encoding utf8
"OVERALL $overall complete=$complete failed=$($failed -join ',') build $before unchanged=$($before -eq $after)"
exit $(switch($overall){ 'FULL_PASS' { 0 } 'PARTIAL_PASS' { 3 } default { 1 } })
