$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class DamarFg{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();}'
$ae=[System.Windows.Automation.AutomationElement]
$walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
function Search-Window($root,$scope) {
  $filter=[System.Windows.Automation.Condition]::TrueCondition
  if($aid -or $strict) {
    $prop=if($aid){$ae::AutomationIdProperty}else{$ae::NameProperty}
    $val=if($aid){$aid}else{$name}
    $filter=[System.Windows.Automation.PropertyCondition]::new($prop,$val,[System.Windows.Automation.PropertyConditionFlags]::IgnoreCase)
  }
  $best=$null
  $rank=999
  $size=[double]::MaxValue
  $matches=0
  $elements=$root.FindAll($scope,$filter)
  foreach($el in $elements){
    if(++$script:visited -gt 12000){throw 'UIA_LIMIT'}
    try{
      $c=$el.Current
      if($aid -and $c.AutomationId -ne $aid){continue}
      if($ctype -and $c.ControlType.ProgrammaticName -ne "ControlType.$ctype"){continue}
      $score=0
      if($name -and $c.Name -ne $name){
        if($strict -or $c.Name.IndexOf($name,[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
        $score=if($c.Name.StartsWith($name,[StringComparison]::OrdinalIgnoreCase)){1}else{2}
      }
      if($c.IsOffscreen){continue}
      $rect=$c.BoundingRectangle
      if($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0){continue}
      $matches++
      $area=$rect.Width*$rect.Height
      if($score -lt $rank -or ($rank -eq $score -and $area -lt $size)){
        $rank=$score
        $size=$area
        $best=$el
      }
    }catch{continue}
  }
  if(!$best){return}
  $c=$best.Current
  $r=$c.BoundingRectangle
  $clickable=$false
  if($req.click -and $matches -eq 1 -and $c.IsEnabled -and !$c.IsOffscreen){
    $point=[Windows.Point]::new([Math]::Round($r.X+$r.Width/2),[Math]::Round($r.Y+$r.Height/2))
    $hit=$ae::FromPoint($point)
    $sameWindow=$false
    for($i=0;$hit -and $i -lt 12;$i++){
      if([System.Windows.Automation.Automation]::Compare($hit,$best)){$clickable=$true;break}
      try{
        $hc=$hit.Current
        if($hc.ProcessId -eq $c.ProcessId -and $hc.NativeWindowHandle -eq $fg.ToInt64()){$sameWindow=$true}
      }catch{}
      $hit=$walker.GetParent($hit)
    }
    # WinUI/XAML islands (e.g. Microsoft Paint) expose a DesktopChildSiteBridge
    # pane instead of the individual ribbon button at FromPoint. Since strict
    # lookup only searches the foreground window, a hit in that same top-level
    # window and process means the target is not occluded.
    if(-not $clickable -and $sameWindow){$clickable=$true}
  }
  return @{found=$true;name=$c.Name;automation_id=$c.AutomationId;control_type=$c.ControlType.ProgrammaticName.Replace('ControlType.','');
    class_name=$c.ClassName;process_id=$c.ProcessId;ambiguous=($matches -gt 1);clickable=$clickable;
    rect=@{x=$r.X;y=$r.Y;width=$r.Width;height=$r.Height}}
}
function Resolve-Target($req){
  $name=$req.name
  $aid=$req.id
  $ctype=$req.kind
  $strict=$req.click -or $req.exact
  $script:visited=0
  $fg=[DamarFg]::GetForegroundWindow()
  $scope=[System.Windows.Automation.TreeScope]::Subtree
  if($fg -ne [IntPtr]::Zero){
    $window=$ae::FromHandle($fg)
    $found=Search-Window $window $scope
    if($found){return $found}
  }
  if(!$strict){
    $windows=$ae::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)
    foreach($w in $windows){
      if($w.Current.NativeWindowHandle -eq $fg.ToInt64()){continue}
      try{$found=Search-Window $w $scope}catch{continue}
      if($found){return $found}
    }
  }
  return @{found=$false}
}
while($null -ne ($line=[Console]::ReadLine())){
  try{
    $req=ConvertFrom-Json -InputObject $line
    if($req.warm){[Console]::WriteLine('{"found":false,"ready":true}');continue}
    $v=Resolve-Target $req
    $v['visited']=$script:visited
    [Console]::WriteLine((ConvertTo-Json -InputObject $v -Compress -Depth 4))
  }catch{[Console]::WriteLine('{"error":"UIA_QUERY"}')}
}
