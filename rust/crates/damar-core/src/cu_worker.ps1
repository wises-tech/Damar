$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class DamarFg{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();}'
$ae=[System.Windows.Automation.AutomationElement]
$walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:vs=[System.Windows.Forms.SystemInformation]::VirtualScreen
function Num($v){if($v -is [double] -and ([double]::IsInfinity($v) -or [double]::IsNaN($v))){return 0};return [int]$v}
function On-Screen($r){
  if($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0){return $false}
  $cx=$r.X+$r.Width/2
  $cy=$r.Y+$r.Height/2
  return ($cx -ge $script:vs.Left -and $cx -le ($script:vs.Left+$script:vs.Width-1) -and
          $cy -ge $script:vs.Top -and $cy -le ($script:vs.Top+$script:vs.Height-1))
}
function Element-Info($el,$matches){
  $c=$el.Current
  $r=$c.BoundingRectangle
  $pats=@()
  try{foreach($pp in $c.GetSupportedPatterns()){$pats+=$pp.ProgrammaticName.Replace('PatternIdentifiers.Pattern','')}}catch{}
  return @{found=$true;name=$c.Name;automation_id=$c.AutomationId;
    control_type=$c.ControlType.ProgrammaticName.Replace('ControlType.','');
    class_name=$c.ClassName;process_id=$c.ProcessId;ambiguous=($matches -gt 1);
    enabled=$c.IsEnabled;offscreen=$c.IsOffscreen;patterns=$pats;
    rect=@{x=(Num $r.X);y=(Num $r.Y);width=(Num $r.Width);height=(Num $r.Height)}}
}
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
      # Minimized/synthetic windows report IsOffscreen=false but coordinates
      # like x=-31738. Never return an element outside the virtual screen.
      if(-not (On-Screen $rect)){$script:offscreen++;continue}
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
  $script:offscreen=0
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
      try{
        if($w.Current.IsOffscreen){continue}
        if(-not (On-Screen $w.Current.BoundingRectangle)){continue}
        $found=Search-Window $w $scope
      }catch{continue}
      if($found){return $found}
    }
  }
  return @{found=$false;offscreen=$script:offscreen}
}
function Find-Element($root,$req){
  $aid=[string]$req.id
  $name=[string]$req.name
  $ctype=[string]$req.kind
  $cond=[System.Windows.Automation.Condition]::TrueCondition
  if($aid){$cond=[System.Windows.Automation.PropertyCondition]::new($ae::AutomationIdProperty,$aid)}
  elseif($name){$cond=[System.Windows.Automation.PropertyCondition]::new($ae::NameProperty,$name)}
  $all=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)
  $best=$null;$size=[double]::MaxValue;$matches=0;$visited=0
  foreach($el in $all){
    if(++$visited -gt 4000){break}
    try{
      $c=$el.Current
      if($aid -and $c.AutomationId -ne $aid){continue}
      if($name -and $c.Name -ne $name){continue}
      if($ctype -and $c.ControlType.ProgrammaticName -ne "ControlType.$ctype"){continue}
      if($c.IsOffscreen){continue}
      $r=$c.BoundingRectangle
      if($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0){continue}
      if(-not (On-Screen $r)){continue}
      $matches++
      $area=$r.Width*$r.Height
      if($area -lt $size){$size=$area;$best=$el}
    }catch{continue}
  }
  if(!$best){return $null}
  return @{el=$best;info=(Element-Info $best $matches)}
}
function Root-For($req){
  if($req.hwnd){
    try{$handle=[IntPtr]::new([Convert]::ToInt64([string]$req.hwnd,16))}catch{return $null}
  }else{$handle=[DamarFg]::GetForegroundWindow()}
  if($handle -eq [IntPtr]::Zero){return $null}
  try{return $ae::FromHandle($handle)}catch{return $null}
}
function Run-Op($req){
  $op=[string]$req.op
  $root=Root-For $req
  if(!$root){return @{found=$false;error='WINDOW_NOT_FOUND'}}
  if($op -eq 'inventory'){
    $limit=120
    if($req.limit){$limit=[int]$req.limit}
    $items=New-Object System.Collections.ArrayList
    $queue=New-Object System.Collections.Queue
    $queue.Enqueue($root)
    while($queue.Count -gt 0 -and $items.Count -lt $limit){
      $cur=$queue.Dequeue()
      try{
        $c=$cur.Current
        $r=$c.BoundingRectangle
        $pats=@()
        try{foreach($pp in $c.GetSupportedPatterns()){$pats+=$pp.ProgrammaticName.Replace('PatternIdentifiers.Pattern','')}}catch{}
        [void]$items.Add(@{name=$c.Name;automation_id=$c.AutomationId;
          control_type=$c.ControlType.ProgrammaticName.Replace('ControlType.','');
          enabled=$c.IsEnabled;offscreen=(-not (On-Screen $r));
          rect=@{x=(Num $r.X);y=(Num $r.Y);width=(Num $r.Width);height=(Num $r.Height)};patterns=$pats})
        $child=$walker.GetFirstChild($cur)
        while($child){$queue.Enqueue($child);$child=$walker.GetNextSibling($child)}
      }catch{}
    }
    return @{found=$true;count=$items.Count;window=@{name=$root.Current.Name;process_id=$root.Current.ProcessId};elements=$items}
  }
  elseif($op -eq 'invoke'){
    $found=Find-Element $root $req
    if(!$found){return @{found=$false}}
    $el=$found.el;$ok=$false;$how=''
    try{$el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke();$ok=$true;$how='invoke'}catch{}
    if(!$ok){try{$el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select();$ok=$true;$how='select'}catch{}}
    if(!$ok){try{$el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle();$ok=$true;$how='toggle'}catch{}}
    return @{found=$true;invoked=$ok;how=$how;target=$found.info}
  }
  elseif($op -eq 'set'){
    $found=Find-Element $root $req
    if(!$found){return @{found=$false}}
    $el=$found.el
    $vp=$el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $vp.SetValue([string]$req.text)
    $back=[string]$vp.Current.Value
    return @{found=$true;set=$true;value=$back;verified=($back -eq [string]$req.text);target=$found.info}
  }
  elseif($op -eq 'focus'){
    $found=Find-Element $root $req
    if(!$found){return @{found=$false}}
    $found.el.SetFocus()
    return @{found=$true;focused=$true;target=$found.info}
  }
  elseif($op -eq 'read'){
    $found=Find-Element $root $req
    if(!$found){return @{found=$false}}
    $val=$null
    try{$val=[string]$found.el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value}catch{}
    if($null -eq $val){try{$val=[string]$found.el.Current.Name}catch{}}
    return @{found=$true;value=$val;target=$found.info}
  }
  elseif($op -eq 'type'){
    $text=[string]$req.text
    [System.Windows.Forms.SendKeys]::SendWait($text)
    return @{found=$true;sent=$true;chars=$text.Length;verified=$true}
  }
  return @{found=$false;error='UIA_UNKNOWN_OP'}
}
while($null -ne ($line=[Console]::ReadLine())){
  try{
    $req=ConvertFrom-Json -InputObject $line
    if($req.warm){[Console]::WriteLine('{"found":false,"ready":true}');continue}
    if($req.op){
      try{
        $v=Run-Op $req
        if($null -eq $v['found']){$v['found']=$false}
        [Console]::WriteLine((ConvertTo-Json -InputObject $v -Compress -Depth 6))
      }catch{[Console]::WriteLine('{"found":false,"error":"QUERY"}')}
      continue
    }
    $v=Resolve-Target $req
    $v['visited']=$script:visited
    [Console]::WriteLine((ConvertTo-Json -InputObject $v -Compress -Depth 4))
  }catch{[Console]::WriteLine('{"error":"UIA_QUERY"}')}
}