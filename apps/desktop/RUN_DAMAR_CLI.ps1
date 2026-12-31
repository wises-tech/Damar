# damar                    new session
# damar resume [id]        session picker, or resume one session (full id or unique 8+ character prefix)
# damar sessions           list saved sessions
# -Command "<command>"    run one CLI command (e.g. -Command "status" or -Command "provider status") and exit
# -Session <Core dir> selects the private Core data directory; the profile remembers the last one.
param([Parameter(Position=0)][string]$Verb,[Parameter(Position=1)][string]$Target,[string]$Command,[string]$Session,[Alias('Profile')][string]$UiProfile,[string]$CoreUrl)
$ErrorActionPreference='Stop'
# Live Core binding: data dir defaults to the installed Damar data root so the
# TUI reads the persistent Core token and talks to Core 127.0.0.1:29623.
$LiveDataDir=Join-Path $env:APPDATA 'Damar'
if (-not $env:DAMAR_RUST_DATA_DIR) { $env:DAMAR_RUST_DATA_DIR=$LiveDataDir }
if (-not $env:DAMAR_DATA_ROOT) { $env:DAMAR_DATA_ROOT=$env:DAMAR_RUST_DATA_DIR }
if (-not $UiProfile) { $UiProfile=Join-Path $env:DAMAR_DATA_ROOT 'profile' }
$Node=Join-Path $PSScriptRoot 'inherited-v53\node.exe'
if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) {
    $Node=Join-Path $PSScriptRoot '..\..\data\tools\node\node.exe'
    if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) {
        $SystemNode=Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $SystemNode) { throw 'Node.js tidak ditemukan. Jalankan scripts\setup.ps1 atau pasang Node.js.' }
        $Node=$SystemNode.Source
    }
}
$Entry=Join-Path $PSScriptRoot 'src\cli\w5-main.cjs'
if (-not $Command) {
 if ($Verb -and $Verb -notin @('resume','sessions')) { throw "Unknown command '$Verb'. Use: damar, damar resume [session-id], damar sessions." }
 if ($Target -and ($Verb -ne 'resume' -or $Target -notmatch '^(?:[A-Fa-f0-9]{8,64}|ctl-[0-9]{4,}|presence-rust)$')) { throw 'Invalid session id.' }
}
if ($Command -and ($Command.Contains('"') -or $Command -match '[\r\n]')) { throw 'Invalid command text.' }
if (-not ('DamarCliConsoleMode' -as [type])) {
 Add-Type 'using System; using System.Runtime.InteropServices; public static class DamarCliConsoleMode { [DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int n); [DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h,out uint mode); [DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h,uint mode); }'
}
$InputHandle=[DamarCliConsoleMode]::GetStdHandle(-10)
[uint32]$InputMode=0
$HasInputMode=[DamarCliConsoleMode]::GetConsoleMode($InputHandle,[ref]$InputMode)
$StartInfo=New-Object System.Diagnostics.ProcessStartInfo
$StartInfo.FileName=$Node
$StartInfo.UseShellExecute=$false
$StartInfo.WorkingDirectory=$PSScriptRoot
$StartInfo.EnvironmentVariables['DAMAR_CLI_RESTARTABLE']='1'
# The agent's workspace is the directory DAMAR was launched from (protected sources are refused by Core).
$StartInfo.EnvironmentVariables['DAMAR_WORKSPACE']=(Get-Location).ProviderPath
$StartInfo.EnvironmentVariables['DAMAR_RUST_DATA_DIR']=$env:DAMAR_RUST_DATA_DIR
$StartInfo.EnvironmentVariables['DAMAR_DATA_ROOT']=$env:DAMAR_DATA_ROOT
if ($Session -and ($Session.Contains('"') -or $Session -match '[\r\n]')) { throw 'Invalid session path.' }
if ($UiProfile -and ($UiProfile.Contains('"') -or $UiProfile -match '[\r\n]')) { throw 'Invalid profile path.' }
$StartInfo.Arguments='"'+$Entry+'"'
if ($Session) { $StartInfo.Arguments+=' --session "'+$Session.TrimEnd('\')+'"' }
# Private cross-session profile: theme, banner and last provider/model (never credentials).
if ($UiProfile) { New-Item -ItemType Directory -Force $UiProfile | Out-Null; $StartInfo.Arguments+=' --profile "'+$UiProfile.TrimEnd('\')+'"' }
if ($CoreUrl) { $u=$null;if(-not [Uri]::TryCreate($CoreUrl,[UriKind]::Absolute,[ref]$u) -or $u.Scheme -ne 'http' -or $u.Host -ne '127.0.0.1' -or $u.AbsolutePath -ne '/' -or $u.Query -or $u.Fragment){throw 'Invalid loopback Core URL.'};$StartInfo.EnvironmentVariables['DAMAR_CORE_URL']=$u.GetLeftPart([UriPartial]::Authority) }
if ($Command) { $StartInfo.Arguments+=' --command "'+$Command+'"' }
$BaseArguments=$StartInfo.Arguments
if (-not $Command -and $Verb) { $StartInfo.Arguments+=' '+$Verb; if ($Target) { $StartInfo.Arguments+=' '+$Target.ToLowerInvariant() } }
try {
  do {
   $Child=[System.Diagnostics.Process]::Start($StartInfo)
   $Child.WaitForExit()
   $Code=$Child.ExitCode
   $Child.Dispose();$Child=$null
   if ($Code -eq 75) {
    $Marker=Join-Path $UiProfile 'cli-restart-session.json'
    if (-not (Test-Path -LiteralPath $Marker -PathType Leaf)) { throw 'CLI_RESTART_SESSION_MARKER_MISSING' }
    try { $ResumeState=Get-Content -LiteralPath $Marker -Raw | ConvertFrom-Json } catch { throw 'CLI_RESTART_SESSION_MARKER_INVALID' }
    if ($ResumeState.sessionId -notmatch '^(?:[a-f0-9]{64}|ctl-[0-9]{10,})$') { throw 'CLI_RESTART_SESSION_MARKER_INVALID' }
    Remove-Item -LiteralPath $Marker -ErrorAction Stop
    $StartInfo.Arguments=$BaseArguments+' resume '+$ResumeState.sessionId
   }
  } while ($Code -eq 75)
} finally {
 if ($HasInputMode) { [DamarCliConsoleMode]::SetConsoleMode($InputHandle,$InputMode) | Out-Null }
 if ($Child) { $Child.Dispose() }
}
exit $Code
