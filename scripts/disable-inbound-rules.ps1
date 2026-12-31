$ErrorActionPreference = 'Continue'
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$p = New-Object Security.Principal.WindowsPrincipal($id)
"admin=" + $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
"user=" + $id.Name

$rules = @(
  'RemoteDesktop-UserMode-In-TCP',
  'RemoteDesktop-UserMode-In-UDP',
  'RemoteDesktop-Shadow-In-TCP',
  'FPS-SMB-In-TCP',
  '{7C94ACC9-AB19-459C-A16B-43AA9E90B308}',
  '{3711F56A-49C8-4829-94DB-509E838100ED}',
  'FPS-NB_Session-In-TCP',
  '{AB695156-5DA9-4A6F-93E6-D514268AE375}',
  'VIRT-WMI-RPCSS-In-TCP-NoScope',
  'VIRTCL-WMI-RPCSS-In-TCP-NoScope',
  'RemoteAssistance-DCOM-In-TCP-NoScope-Active'
)

foreach ($r in $rules) {
  try {
    Set-NetFirewallRule -Name $r -Enabled False -ErrorAction Stop
    "DISABLED $r"
  } catch {
    "FAIL $r : " + $_.Exception.Message
  }
}
"--- state ---"
Get-NetFirewallRule -Name $rules | Select-Object Name, Enabled | Format-Table -AutoSize | Out-String -Width 250
