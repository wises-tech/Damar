# Isolated Computer-Use fixture application (Owner-side test only; never agent code).
# A small always-on-top WinForms window whose actions write a ground-truth state file the
# test compares against what the Computer-Use broker actually dispatched. Run with:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests/fixtures/cu-app.ps1 -StateFile <path> [-Title <name>]
param(
  [Parameter(Mandatory = $true)][string]$StateFile,
  [string]$Title = "DAMAR-CU-FIXTURE"
)
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class CuDpiHelper { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[CuDpiHelper]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$state = @{ title = $Title; pressed = 0; typed = ""; drag = $null; dragMoves = 0; dragCount = 0; dragStart = $null; controls = @{}; closed = $false }

function Save-State {
  $json = $state | ConvertTo-Json -Depth 4 -Compress
  [System.IO.File]::WriteAllText($StateFile, $json)
}

$form = New-Object System.Windows.Forms.Form
$form.Text = $Title
$form.Size = New-Object System.Drawing.Size(420, 300)
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Location = New-Object System.Drawing.Point(140, 140)
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::White

$label = New-Object System.Windows.Forms.Label
$label.Name = "lState"
$label.Text = "state: idle"
$label.SetBounds(20, 20, 340, 24)

$button = New-Object System.Windows.Forms.Button
$button.Name = "bPress"
$button.Text = "CuTombol"
$button.SetBounds(20, 60, 120, 40)
$button.Add_Click({
  $state.pressed = $state.pressed + 1
  $label.Text = "state: pressed " + $state.pressed
  # A strong whole-window visual change (background flip) so a capture-based
  # "screen region changed" verification is deterministic, never marginal.
  if ($form.BackColor -eq [System.Drawing.Color]::White) { $form.BackColor = [System.Drawing.Color]::FromArgb(255, 190, 60) }
  else { $form.BackColor = [System.Drawing.Color]::White }
  Save-State
})

$text = New-Object System.Windows.Forms.TextBox
$text.Name = "tText"
$text.SetBounds(20, 115, 340, 30)
$text.Add_TextChanged({
  $state.typed = $text.Text
  $label.Text = "state: typed " + $text.Text.Length
  Save-State
})

$dragSurface = New-Object System.Windows.Forms.Panel
$dragSurface.Name = "dragSurface"
$dragSurface.SetBounds(200, 155, 180, 78)
$dragSurface.BackColor = [System.Drawing.Color]::LightGray
$dragSurface.Add_MouseDown({ param($sender, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    $p = $sender.PointToScreen($e.Location)
    $state.dragStart = @{ x = $p.X; y = $p.Y }
    $state.dragMoves = 0
    $dragSurface.Capture = $true
  }
})
$dragSurface.Add_MouseMove({ param($sender, $e) if ($state.dragStart) { $state.dragMoves++ } })
$dragSurface.Add_MouseUp({ param($sender, $e)
  if ($state.dragStart) {
    $p = $sender.PointToScreen($e.Location)
    $state.drag = @{ start = $state.dragStart; end = @{ x = $p.X; y = $p.Y }; moves = $state.dragMoves }
    $state.dragStart = $null
    $state.dragCount++
    $dragSurface.BackColor = if (($state.dragCount % 2) -eq 0) { [System.Drawing.Color]::LightSteelBlue } else { [System.Drawing.Color]::LightCoral }
    Save-State
  }
})

$form.Controls.AddRange(@($label, $button, $text, $dragSurface))

$form.Add_Shown({
  foreach ($control in @($button, $text, $label, $dragSurface)) {
    $point = $control.PointToScreen((New-Object System.Drawing.Point(0, 0)))
    $state.controls[$control.Name] = @{ x = $point.X; y = $point.Y; w = $control.Width; h = $control.Height }
  }
  Save-State
})

$form.Add_FormClosed({ $state.closed = $true; Save-State })

[System.Windows.Forms.Application]::Run($form)
