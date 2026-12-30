# Read-only Computer Use benchmark. No clicks, key presses or screen captures.
param([int]$Samples=5,[int]$Port=29623,[string]$Button='Start')
$ErrorActionPreference='Stop'
if ($Samples -lt 3 -or $Samples -gt 50){throw 'Use 3 to 50 samples'}
$dir=if ($env:DAMAR_RUST_DATA_DIR){$env:DAMAR_RUST_DATA_DIR}else{Join-Path $env:APPDATA 'Damar'}
$owner=(Get-Content (Join-Path $dir 'core-tokens.json') -Raw|ConvertFrom-Json).owner
$headers=@{Authorization='Bearer '+$owner}
$base="http://127.0.0.1:$Port/api/computer-use"
function Invoke-DamarProbe($Endpoint,$Payload) {
    $body=[Text.Encoding]::UTF8.GetBytes(($Payload|ConvertTo-Json -Compress -Depth 6))
    (Invoke-RestMethod "$base/$Endpoint" -Method Post -Headers $headers -ContentType 'application/json' -MaximumRedirection 0 -Body $body -TimeoutSec 25).data
}
foreach ($options in @(@{dryRun=$true},@{dry_run=$true},@{})){
    $options.actions=@(@{kind='observe'})
    $v=Invoke-DamarProbe execute $options
    if($v.executed -ne $false -or $v.dry_run -ne $true){throw 'Unexpected dry run result'}
}
foreach($bad in @(@{dryRun=$true;dry_run=$false},@{dryRun='invalid'})){
    $bad.actions=@(@{kind='observe'})
    try{
        $null=Invoke-DamarProbe execute $bad
        throw 'Invalid simulation flags accepted'
    }catch{
        if([int]$_.Exception.Response.StatusCode -ne 400){throw}
    }
}
foreach($q in @(@{name=$Button;control_type='Button';click=$false},@{automation_id='DamarBenchmarkNoSuchElement0712';click=$false})){
    $times=@()
    $hits=0
    for ($i=0;$i -le $Samples;$i++){
        $clock=[Diagnostics.Stopwatch]::StartNew()
        $result=Invoke-DamarProbe ground $q
        $elapsed=$clock.ElapsedMilliseconds
        if($i -eq 0){$first=$elapsed;continue}
        if($result.found){$hits++}
        $times+=$elapsed
    }
    $sorted=@($times|Sort-Object)
    [pscustomobject]@{
        Query=if($q.name){'Button'}else{'Missing ID'}
        FirstMs=$first
        MedianMs=$sorted[[int][Math]::Floor($Samples/2)]
        MaxMs=$sorted[-1]
        Hits=$hits
        Samples=$Samples
    }
}
