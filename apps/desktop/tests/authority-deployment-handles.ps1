param([Parameter(Mandatory=$true)][string]$Assembly, [Parameter(Mandatory=$true)][string]$Fixture)
$ErrorActionPreference = 'Stop'
[void][Reflection.Assembly]::LoadFile($Assembly)
$flags = [Reflection.BindingFlags]'Instance,NonPublic'
$type = [AuthorityService]
$constructor = $type.GetConstructor($flags, $null, [type[]]@([string],[bool]), $null)
$pin = $type.GetMethod('PinDeployment', $flags)
$handles = $type.GetField('deploymentHandles', $flags)
function New-HostFixture {
    $arguments = New-Object object[] 2
    $arguments[0] = [string](Join-Path $Fixture 'host.json')
    $arguments[1] = [bool]$false
    $hostObject = $constructor.Invoke($arguments)
    $config = [AuthorityService+Config]::new()
    $config.Node = Join-Path $Fixture 'node.bin'
    $config.Worker = Join-Path $Fixture 'worker.cjs'
    $config.EngineConfig = Join-Path $Fixture 'engine.json'
    $config.Storage = Join-Path $Fixture 'state'
    $type.GetField('config', $flags).SetValue($hostObject, $config)
    return $hostObject
}
function Close-Fixture($object) {
    foreach ($handle in $handles.GetValue($object)) { $handle.Dispose() }
}
New-Item -ItemType Directory -Path (Join-Path $Fixture 'state') | Out-Null
[IO.File]::WriteAllText((Join-Path $Fixture 'state\admission.jsonl'), '{}')
foreach ($name in @('host.json','node.bin','worker.cjs','engine.json','protected-admission.cjs')) {
    [IO.File]::WriteAllText((Join-Path $Fixture $name), '{}')
}
$object = New-HostFixture
try {
    $pin.Invoke($object, @())
    $target = Join-Path $Fixture 'worker.cjs'
    $denied = $false
    try { [IO.File]::WriteAllText($target, 'mutated') } catch { $denied = $true }
    if (-not $denied) { throw 'PIN_WRITE_NOT_DENIED' }
    $denied = $false
    try { [IO.File]::Move($target, $target + '.renamed') } catch { $denied = $true }
    if (-not $denied) { throw 'PIN_RENAME_NOT_DENIED' }
    $attack = Join-Path $Fixture 'concurrent-attack.ps1'
    [IO.File]::WriteAllText($attack, @'
param([string]$Target)
$ErrorActionPreference='Stop'
for($i=0;$i -lt 20;$i++) {
    try { [IO.File]::WriteAllText($Target,'concurrent'); exit 21 } catch {}
    try { [IO.File]::Move($Target,$Target+'.swap'); exit 22 } catch {}
    try { [IO.File]::Delete($Target); exit 23 } catch {}
}
exit 0
'@)
    & powershell.exe -NoProfile -NonInteractive -File $attack -Target $target
    if ($LASTEXITCODE -ne 0) { throw 'CONCURRENT_MUTATION_NOT_DENIED' }
    if ([IO.File]::ReadAllText($target) -ne '{}') { throw 'CONCURRENT_CONTENT_CHANGED' }
    $journal = Join-Path $Fixture 'state\admission.jsonl'
    [IO.File]::AppendAllText($journal, "`n")
    $denied = $false
    try { [IO.File]::Move($journal, $journal + '.swap') } catch { $denied = $true }
    if (-not $denied) { throw 'JOURNAL_REPLACEMENT_NOT_DENIED' }
} finally { Close-Fixture $object }
$link = Join-Path $Fixture 'worker-link.cjs'
New-Item -ItemType HardLink -Path $link -Target (Join-Path $Fixture 'worker.cjs') | Out-Null
$object = New-HostFixture
try {
    $denied = $false
    try { $pin.Invoke($object, @()) } catch { $denied = $_.Exception.ToString().Contains('AUTHORITY_PIN_OBJECT_INVALID') }
    if (-not $denied) { throw 'PIN_HARDLINK_NOT_DENIED' }
} finally { Close-Fixture $object }
Write-Output 'DEPLOYMENT_HANDLES_PASS'
Remove-Item -LiteralPath $link
$state = Join-Path $Fixture 'state'
$other = Join-Path $Fixture 'other-state'
New-Item -ItemType Directory -Path $other | Out-Null
Remove-Item -LiteralPath (Join-Path $state 'admission.jsonl')
Remove-Item -LiteralPath $state
New-Item -ItemType Junction -Path $state -Target $other | Out-Null
$object = New-HostFixture
try {
    $denied = $false
    try { $pin.Invoke($object, @()) } catch { $denied = $_.Exception.ToString().Contains('AUTHORITY_PIN_OBJECT_INVALID') }
    if (-not $denied) { throw 'PIN_REPARSE_NOT_DENIED' }
} finally { Close-Fixture $object }
[IO.Directory]::Delete($state)
Write-Output 'DEPLOYMENT_REPARSE_PASS'
# Ordinary-user-owned bootstrap must never be parsed, including syntactically valid config.
$bootstrap = $type.GetMethod('ReadBootstrap', $flags)
$bootstrapFile = Join-Path ([IO.Path]::GetDirectoryName($Assembly)) 'bootstrap-untrusted.json'
[IO.File]::WriteAllText($bootstrapFile, '{}')
$arguments = New-Object object[] 2
$arguments[0] = [string]$bootstrapFile
$arguments[1] = [bool]$false
$object = $constructor.Invoke($arguments)
try {
    $denied = $false
    try { $bootstrap.Invoke($object, @()) } catch {
        $denied = $_.Exception.ToString().Contains('AUTHORITY_BOOTSTRAP_SERVICE_IDENTITY_REQUIRED') -or $_.Exception.ToString().Contains('AUTHORITY_BOOTSTRAP_OWNER_UNTRUSTED') -or $_.Exception.ToString().Contains('AUTHORITY_BOOTSTRAP_ACL_UNTRUSTED')
    }
    if (-not $denied) { throw 'UNTRUSTED_BOOTSTRAP_NOT_DENIED' }
} finally { Close-Fixture $object }
Write-Output 'BOOTSTRAP_UNTRUSTED_PASS'
$object = New-HostFixture
$state = Join-Path $Fixture 'state'
New-Item -ItemType Directory -Path $state | Out-Null
[IO.File]::WriteAllText((Join-Path $state 'admission.jsonl'), '{}')
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [IO.Directory]::GetAccessControl($state)
$acl.SetAccessRuleProtection($true, $false)
foreach ($trusted in @($sid, [Security.Principal.SecurityIdentifier]'S-1-5-18', [Security.Principal.SecurityIdentifier]'S-1-5-32-544')) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($trusted, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit', [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
    $acl.AddAccessRule($rule)
}
[IO.Directory]::SetAccessControl($state, $acl)
$markerPath = Join-Path $state 'authority-host.uncertain'
$type.GetField('config', $flags).GetValue($object).ServiceSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$type.GetField('uncertaintyFile', $flags).SetValue($object, $markerPath)
$beginMarker = $type.GetMethod('BeginMarker', $flags)
$completeMarker = $type.GetMethod('CompleteMarker', $flags)
$latchMarker = $type.GetMethod('LatchUncertain', $flags)
try {
    $pin.Invoke($object, @())
    $beginMarker.Invoke($object, @())
    foreach ($operation in @('write','rename','delete')) {
        $denied=$false
        try {
            if ($operation -eq 'write') { [IO.File]::WriteAllText($markerPath,'tamper') }
            elseif ($operation -eq 'rename') { [IO.File]::Move($markerPath,$markerPath+'.swap') }
            else { [IO.File]::Delete($markerPath) }
        } catch { $denied=$true }
        if (-not $denied) { throw ('MARKER_'+$operation+'_NOT_DENIED') }
    }
    [void]$latchMarker.Invoke($object,@())
    $read=[IO.FileStream]::new($markerPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]7)
    try { $reader=[IO.StreamReader]::new($read); if ($reader.ReadToEnd() -ne "AUTHORITY_OUTCOME_UNKNOWN`n") { throw 'MARKER_UNCERTAINTY_NOT_DURABLE' } }
    finally { $read.Dispose() }
    $completeMarker.Invoke($object,@())
    if (Test-Path -LiteralPath $markerPath) { throw 'MARKER_HANDLE_DELETE_FAILED' }
} finally {
    $marker=$type.GetField('uncertaintyMarker',$flags).GetValue($object)
    if ($null -ne $marker) { $marker.Dispose() }
    Close-Fixture $object
}
Write-Output 'MARKER_HANDLES_PASS'
# Crash the marker-owning child at both durable boundaries, without graceful disposal.
$crash = Join-Path $Fixture 'marker-crash-child.ps1'
[IO.File]::WriteAllText($crash, @'
param([string]$Assembly,[string]$Fixture,[string]$Stage)
$ErrorActionPreference='Stop'
[void][Reflection.Assembly]::LoadFile($Assembly)
$type=[AuthorityService]
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
$ctor=$type.GetConstructor($flags,$null,[type[]]@([string],[bool]),$null)
$arguments=New-Object object[] 2
$arguments[0]=[string](Join-Path $Fixture 'host.json')
$arguments[1]=[bool]$false
$object=$ctor.Invoke($arguments)
$cfg=[AuthorityService+Config]::new()
$cfg.Node=Join-Path $Fixture 'node.bin'; $cfg.Worker=Join-Path $Fixture 'worker.cjs'
$cfg.EngineConfig=Join-Path $Fixture 'engine.json'; $cfg.Storage=Join-Path $Fixture 'state'
$cfg.ServiceSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$type.GetField('config',$flags).SetValue($object,$cfg)
$type.GetField('uncertaintyFile',$flags).SetValue($object,(Join-Path $cfg.Storage 'authority-host.uncertain'))
$type.GetMethod('PinDeployment',$flags).Invoke($object,@())
$type.GetMethod('BeginMarker',$flags).Invoke($object,@())
if($Stage -eq 'latched') { [void]$type.GetMethod('LatchUncertain',$flags).Invoke($object,@()) }
[Environment]::Exit(0)
'@)
foreach ($stage in @('in-flight','latched')) {
    & powershell.exe -NoProfile -NonInteractive -File $crash -Assembly $Assembly -Fixture $Fixture -Stage $stage
    if ($LASTEXITCODE -ne 0) { throw ('MARKER_CRASH_CHILD_FAILED_'+$stage) }
    $expected = if ($stage -eq 'latched') { "AUTHORITY_OUTCOME_UNKNOWN`n" } else { "AUTHORITY_IN_FLIGHT`n" }
    if ([IO.File]::ReadAllText($markerPath) -ne $expected) { throw ('MARKER_CRASH_RECOVERY_FAILED_'+$stage) }
    $exclusive = $false
    try { $stream = [IO.FileStream]::new($markerPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None); $stream.Dispose() }
    catch [IO.IOException] { $exclusive = $true }
    if (-not $exclusive) { throw ('MARKER_CRASH_REPLACED_'+$stage) }
    Remove-Item -LiteralPath $markerPath
}
Write-Output 'MARKER_CRASH_PERSISTENCE_PASS'
$unsafe = [IO.Directory]::GetAccessControl($state)
$everyone = [Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]'S-1-1-0', [Security.AccessControl.FileSystemRights]::ReadAndExecute, [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit', [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
$unsafe.AddAccessRule($everyone)
[IO.Directory]::SetAccessControl($state, $unsafe)
$object = New-HostFixture
$type.GetField('config', $flags).GetValue($object).ServiceSid = $sid.Value
$type.GetField('uncertaintyFile', $flags).SetValue($object, $markerPath)
try {
    $pin.Invoke($object, @())
    $denied = $false
    try { $beginMarker.Invoke($object, @()) } catch { $denied = $_.Exception.ToString().Contains('AUTHORITY_ACL_UNTRUSTED') }
    if (-not $denied) { throw 'UNTRUSTED_MARKER_ACCEPTED' }
    if ($null -ne $type.GetField('uncertaintyMarker',$flags).GetValue($object)) { throw 'UNTRUSTED_MARKER_HANDLE_RETAINED' }
    if (-not (Test-Path -LiteralPath $markerPath)) { throw 'UNTRUSTED_MARKER_NOT_RETAINED' }
} finally {
    Close-Fixture $object
    Remove-Item -LiteralPath $markerPath
}
Write-Output 'MARKER_ACL_REFUSAL_PASS'
