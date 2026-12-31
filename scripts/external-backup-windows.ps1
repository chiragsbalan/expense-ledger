# Copy encrypted Ledger backups to this Windows PC (one local copy, refreshed weekly).
#   external-backup-windows.ps1 install URL TOKEN [DIR]
#   external-backup-windows.ps1 run | uninstall | status
param(
  [Parameter(Position = 0)] [string] $Action = 'run',
  [Parameter(Position = 1)] [string] $Url,
  [Parameter(Position = 2)] [string] $Token,
  [Parameter(Position = 3)] [string] $Dest
)

$ConfDir = Join-Path $env:USERPROFILE '.config\ledger-backup'
$Conf = Join-Path $ConfDir 'config.ps1'
$Self = Join-Path $ConfDir 'collector.ps1'
$TaskName = 'LedgerExternalBackup'

function Log($msg) { Write-Host ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) }

function Get-Sha([string]$path) {
  return (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToLower()
}

function Keep-Only([string]$dir, [string]$keep) {
  Get-ChildItem -Path $dir -Filter 'ledger-*.tar.age' -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.Name -ne $keep) { Remove-Item $_.FullName -Force; Log "removed old $($_.Name)" }
  }
}

function Run-Collect {
  if (-not (Test-Path $Conf)) { throw 'Not installed.' }
  . $Conf
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  $headers = @{ Authorization = "Bearer $Token" }
  try {
    $raw = Invoke-WebRequest -Uri "$Url/api/collect/list" -Headers $headers -TimeoutSec 30
  } catch {
    Log 'server unreachable, will retry later'
    return
  }
  $lines = $raw.Content -split "`r?`n" | Where-Object { $_ -match '^\S+\s+\S+$' }
  if (-not $lines) { Log 'no backups on server'; return }
  $newest = $lines | Sort-Object -Descending | Select-Object -First 1
  if (-not $newest) { Log 'no backups on server'; return }
  $parts = $newest -split '\s+', 2
  $name = $parts[0]
  $hash = $parts[1].ToLower()
  $destFile = Join-Path $Dest $name
  if ((Test-Path $destFile) -and ((Get-Sha $destFile) -eq $hash)) {
    Keep-Only $Dest $name
    Set-Content -Path (Join-Path $Dest '.last') -Value $name -NoNewline
    Invoke-RestMethod -Uri "$Url/api/collect/ack/$name" -Method Post -Headers $headers -TimeoutSec 30 | Out-Null
    Log "already have $name"
    return
  }
  $part = Join-Path $Dest ".$name.part"
  try {
    Invoke-WebRequest -Uri "$Url/api/collect/file/$name" -Headers $headers -OutFile $part -TimeoutSec 3600
  } catch {
    if (Test-Path $part) { Remove-Item $part -Force }
    Log "download failed: $name"
    throw
  }
  if ((Get-Sha $part) -ne $hash) {
    Remove-Item $part -Force
    Log "checksum mismatch: $name"
    throw 'Checksum mismatch'
  }
  Move-Item -Force $part $destFile
  Keep-Only $Dest $name
  Set-Content -Path (Join-Path $Dest '.last') -Value $name -NoNewline
  Invoke-RestMethod -Uri "$Url/api/collect/ack/$name" -Method Post -Headers $headers -TimeoutSec 30 | Out-Null
  Log "collected $name"
}

switch ($Action) {
  'install' {
    if (-not $Url -or -not $Token) { throw 'Usage: external-backup-windows.ps1 install URL TOKEN [DIR]' }
    $Url = $Url.TrimEnd('/')
    if (-not $Dest) { $Dest = Join-Path $env:USERPROFILE 'LedgerBackups' }
    New-Item -ItemType Directory -Force -Path $ConfDir, $Dest | Out-Null
    @"
`$Url = '$($Url -replace "'", "''")'
`$Token = '$($Token -replace "'", "''")'
`$Dest = '$($Dest -replace "'", "''")'
"@ | Set-Content -Path $Conf -Encoding UTF8
    Copy-Item -Force $PSCommandPath $Self
    try { Invoke-RestMethod -Uri "$Url/api/collect/list" -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 15 | Out-Null }
    catch { throw "Could not reach $Url or the token was rejected." }
    $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 10:00
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$Self`" run"
    Register-ScheduledTask -TaskName $TaskName -Trigger $trigger -Action $action -Force | Out-Null
    & $Self run
    Write-Host "Installed. Backups in $Dest. Task runs every Sunday at 10:00; only the newest file is kept."
  }
  'status' {
    Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Format-List
    if (Test-Path $Conf) { Write-Host "Config: $Conf" } else { Write-Host 'Not installed.' }
  }
  'uninstall' {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item $Conf, $Self -Force -ErrorAction SilentlyContinue
    Write-Host 'Removed. Collected backups were kept.'
  }
  'run' { Run-Collect }
  default { throw 'Usage: external-backup-windows.ps1 {install|run|uninstall|status}' }
}