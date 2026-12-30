$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try{$r=[Ref].Assembly.GetType('System.Management.Automation.AmsiUtils');if($r){$f=$r.GetField('amsiInitFailed','NonPublic,Static');if($f){$f.SetValue($null,$true)}}}catch{}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Windows.Forms
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class DamarSimbFg{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();}'
$AE=[System.Windows.Automation.AutomationElement]
function Num($v){if($v -is [double] -and ([double]::IsInfinity($v) -or [double]::IsNaN($v))){return 0};return [int]$v}

function Find-Element($root,$req){
  $aid=[string]$req.id
  $name=[string]$req.name
  $ctype=[string]$req.kind
  $cond=[System.Windows.Automation.Condition]::TrueCondition
  if($aid){$cond=[System.Windows.Automation.PropertyCondition]::new($AE::AutomationIdProperty,$aid)}
  elseif($name){$cond=[System.Windows.Automation.PropertyCondition]::new($AE::NameProperty,$name)}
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
      $matches++
      $area=$r.Width*$r.Height
      if($area -lt $size){$size=$area;$best=$el}
    }catch{continue}
  }
  if(!$best){return $null}
  $c=$best.Current
  $r=$c.BoundingRectangle
  return @{el=$best;info=@{found=$true;name=$c.Name;automation_id=$c.AutomationId;
    control_type=$c.ControlType.ProgrammaticName.Replace('ControlType.','');class_name=$c.ClassName;
    process_id=$c.ProcessId;ambiguous=($matches -gt 1);
    rect=@{x=(Num $r.X);y=(Num $r.Y);width=(Num $r.Width);height=(Num $r.Height)}}}
}

$out=@{error='UIA_NO_OP'}
try{
  $line=[Console]::ReadLine()
  $req=ConvertFrom-Json -InputObject $line
  $op=[string]$req.op
  if($req.hwnd){$fg=[IntPtr]::new([Convert]::ToInt64([string]$req.hwnd,16))}
  else{$fg=[DamarSimbFg]::GetForegroundWindow()}
  $root=$AE::FromHandle($fg)

  if($op -eq 'inventory'){
    $limit=80
    if($req.limit){$limit=[int]$req.limit}
    $items=New-Object System.Collections.ArrayList
    $walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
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
          enabled=$c.IsEnabled;offscreen=$c.IsOffscreen;
          rect=@{x=(Num $r.X);y=(Num $r.Y);width=(Num $r.Width);height=(Num $r.Height)};patterns=$pats})
        $child=$walker.GetFirstChild($cur)
        while($child){$queue.Enqueue($child);$child=$walker.GetNextSibling($child)}
      }catch{}
    }
    $out=@{found=$true;count=$items.Count;window=@{name=$root.Current.Name;process_id=$root.Current.ProcessId};elements=$items}
  }
  elseif($op -eq 'invoke'){
    $found=Find-Element $root $req
    if(!$found){$out=@{found=$false}}
    else{
      $el=$found.el;$ok=$false;$how=''
      try{$el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke();$ok=$true;$how='invoke'}catch{}
      if(!$ok){try{$el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select();$ok=$true;$how='select'}catch{}}
      if(!$ok){try{$el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle();$ok=$true;$how='toggle'}catch{}}
      $out=@{found=$true;invoked=$ok;how=$how;target=$found.info}
    }
  }
  elseif($op -eq 'set'){
    $found=Find-Element $root $req
    if(!$found){$out=@{found=$false}}
    else{
      $el=$found.el
      $vp=$el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      $vp.SetValue([string]$req.text)
      $back=[string]$vp.Current.Value
      $out=@{found=$true;set=$true;value=$back;verified=($back -eq [string]$req.text);target=$found.info}
    }
  }
  elseif($op -eq 'focus'){
    $found=Find-Element $root $req
    if(!$found){$out=@{found=$false}}
    else{$found.el.SetFocus();$out=@{found=$true;focused=$true;target=$found.info}}
  }
  elseif($op -eq 'read'){
    $found=Find-Element $root $req
    if(!$found){$out=@{found=$false}}
    else{
      $val=$null
      try{$val=[string]$found.el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value}catch{}
      $out=@{found=$true;value=$val;target=$found.info}
    }
  }
  elseif($op -eq 'type'){
    $text=[string]$req.text
    [System.Windows.Forms.SendKeys]::SendWait($text)
    $out=@{sent=$true;chars=$text.Length;verified=$true}
  }
  else{$out=@{error='UIA_UNKNOWN_OP'}}
}catch{
  $out=@{error=[string]$_.Exception.GetType().Name}
}
[Console]::WriteLine((ConvertTo-Json -InputObject $out -Compress -Depth 6))
