param(
    [Parameter(Mandatory=$true)][string]$Assembly,
    [Parameter(Mandatory=$true)][string]$AssemblySha256,
    [Parameter(Mandatory=$true)][string]$ExpectedServiceSid,
    [Parameter(Mandatory=$true)][int]$CoreProcessId,
    [Parameter(Mandatory=$true)][long]$CoreProcessStartUtcTicks
)
# Read-only probe: the privileged test harness must launch this under the actual service identity.
# This script never changes identity, privileges, accounts, services, ACLs, or policy.
$ErrorActionPreference = 'Stop'
$coreSid = 'S-1-5-21-1100762739-4108616930-1138116144-1001'
$ownerSid = 'S-1-5-21-1100762739-4108616930-1138116144-1010'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($identity.User.Value -ne $ExpectedServiceSid -or $ExpectedServiceSid -notlike 'S-1-5-80-*' -or $ExpectedServiceSid -in @($coreSid,$ownerSid)) { throw 'PROBE_WRONG_SERVICE_IDENTITY' }
if (([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'PROBE_ADMINISTRATOR_REFUSED' }
$path = [IO.Path]::GetFullPath($Assembly)
# No ordinary-user Temp or source tree is a permitted privileged test binary location.
if (-not $path.StartsWith('C:\ProgramData\DAMAR-ProtectedAuthority-Candidate\', [StringComparison]::OrdinalIgnoreCase)) { throw 'PROBE_PROTECTED_BINARY_REQUIRED' }
if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $AssemblySha256) { throw 'PROBE_BINARY_HASH_MISMATCH' }
[void][Reflection.Assembly]::LoadFile($path)
$token = [IntPtr]::Zero
try {
    $token = [AuthorityService]::OpenCoreTokenBound($CoreProcessId,$coreSid,$CoreProcessStartUtcTicks)
    if ($token -eq [IntPtr]::Zero) { throw 'PROBE_TOKEN_MISSING' }
    [pscustomobject]@{Utc=[DateTime]::UtcNow.ToString('o');ServiceSid=$identity.User.Value;CoreSid=$coreSid;CoreTokenAcquired=$true;HostMutations='None';PrivilegesAdded='None'} | ConvertTo-Json
} catch {
    # Fixed failure code only. No credentials or token contents are printed.
    [pscustomobject]@{Utc=[DateTime]::UtcNow.ToString('o');ServiceSid=$identity.User.Value;CoreTokenAcquired=$false;Error='RESTRICTED_CORE_TOKEN_PROBE_FAILED';HostMutations='None'} | ConvertTo-Json
    throw 'RESTRICTED_CORE_TOKEN_PROBE_FAILED'
} finally {
    if ($token -ne [IntPtr]::Zero) {
        $method = [AuthorityService].GetMethod('CloseHandle',[Reflection.BindingFlags]'Static,NonPublic')
        [void]$method.Invoke($null,@($token))
    }
}
