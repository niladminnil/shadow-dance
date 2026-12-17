param(
    [Parameter(Mandatory=$true)][ValidatePattern('^\d+(,\d+)*$')][string]$BrowserIds,
    [ValidateRange(3,60)][int]$Samples=6
)
$ErrorActionPreference='Stop'
# Select only the process IDs of the isolated browser, supplied by Chromium's
# SystemInfo.getProcessInfo API. A missing counter is not a zero reading.
$ids=[int[]]$BrowserIds.Split(',')
$counterPaths=foreach($set in @('GPU Engine','GPU Process Memory')) {
    foreach($item in (Get-Counter -ListSet $set).PathsWithInstances) {
        if ($item -match '\(pid_(\d+)_.+\)\\(Utilization Percentage|Dedicated Usage|Shared Usage)$' -and
            $ids -contains [int]$Matches[1]) { $item }
    }
}
if (!$counterPaths) {throw 'No GPU counter instances matched the browser PIDs'}
$rows=Get-Counter -Counter $counterPaths -SampleInterval 1 -MaxSamples $Samples | ForEach-Object {
    $engines=@{}
    $owners=@{}
    $shared=$null
    $dedicated=$null
    foreach ($entry in $_.CounterSamples) {
        if ($entry.Status -notin 0,1) {throw "Invalid GPU measurement status $($entry.Status)"}
        if ($entry.InstanceName -notmatch '^pid_(\d+)_(.+)$' -or $ids -notcontains [int]$Matches[1]) {throw 'Unexpected PID in GPU response'}
        $key=$Matches[2]
        $owners[$Matches[1]]=1
        switch -Wildcard ($entry.Path) {
            '*\Utilization Percentage' { $engines[$key]+=$entry.CookedValue }
            '*\Shared Usage'           { $shared+=[long]$entry.CookedValue }
            '*\Dedicated Usage'        { $dedicated+=[long]$entry.CookedValue }
        }
    }
    if (!$engines.Count -or $null -eq $shared -or $null -eq $dedicated) {throw 'Incomplete GPU counter sample'}
    $peak=$engines.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 1
    $processes=Get-Process -Id $ids -ErrorAction SilentlyContinue
    [pscustomobject]@{
        utc=$_.Timestamp.ToUniversalTime().ToString('o')
        measuredPids=[int[]]$owners.Keys
        memoryPids=[int[]]$processes.Id
        privateBytes=($processes|Measure-Object PrivateMemorySize64 -Sum).Sum
        workingSetBytes=($processes|Measure-Object WorkingSet64 -Sum).Sum
        busiestEngine=$peak.Name
        busiestPercent=$peak.Value
        dedicatedBytes=$dedicated
        sharedBytes=$shared
    }
}
if ($rows.Count -ne $Samples) {throw 'Incomplete sampling window'}
$rows | ConvertTo-Json -Depth 4
