# NET-1c 진단(추가 실측 — 계획 밖): 1·2회차에서 LOCAL SERVICE 예약 작업이 "결과 0"인데 폴더에 아무 파일도 남기지 않은 원인 가리기.
# 관리자 PowerShell에서 실행(사용자가 실행). PC를 잠깐 바꾸는 것: 예약 작업 sumun-net1c-d1~d4, 임시 폴더 둘(C:\Windows\Temp\sumun-net1c-diag-<난수>, C:\ProgramData\sumun-net1c-diag-<난수>).
# 끝에 모두 지우고 남은 것을 출력한다(N38). 결과에 사용자 이름·SID·이 PC 주소를 내지 않는다(N40 — 계정은 서비스 계정 이름만).
# 결과: %TEMP%\sumun-net1c-diag.txt(Claude가 읽고 지움)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net1c-diag.ps1
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }

$out = Join-Path $env:TEMP 'sumun-net1c-diag.txt'
$lines = New-Object System.Collections.Generic.List[string]
$tag = [guid]::NewGuid().ToString('N').Substring(0, 8)
$dirs = [ordered]@{ wintemp = "C:\Windows\Temp\sumun-net1c-diag-$tag"; progdata = "C:\ProgramData\sumun-net1c-diag-$tag" }
foreach ($d in $dirs.Values) {
  New-Item -ItemType Directory -Path $d | Out-Null
  icacls $d /grant '*S-1-5-19:(OI)(CI)M' | Out-Null
  Set-Content -Encoding ascii (Join-Path $d 'run.cmd') "@echo off`r`nwhoami > `"%~dp0who-cmdfile.txt`" 2>&1`r`n"
}
$lines.Add("os=" + [Environment]::OSVersion.Version.ToString())
$lines.Add("wintemp_acl_localservice_or_users=" + ((icacls 'C:\Windows\Temp' | Select-String 'LOCAL SERVICE|BUILTIN\\Users|S-1-5-19|S-1-5-32-545' | ForEach-Object { $_.Line.Trim() -replace '^C:\\Windows\\Temp\s*', '' }) -join ' ; '))

# 작업 넷: 계정(LOCAL SERVICE·SYSTEM) × 방식(cmd 한 줄 명령·run.cmd 파일). 한 줄 명령은 두 폴더에 다 쓴다.
$cases = @(
  @{ name = 'sumun-net1c-d1'; user = 'NT AUTHORITY\LOCALSERVICE'; kind = 'inline' },
  @{ name = 'sumun-net1c-d2'; user = 'NT AUTHORITY\LOCALSERVICE'; kind = 'file' },
  @{ name = 'sumun-net1c-d3'; user = 'NT AUTHORITY\SYSTEM'; kind = 'inline' },
  @{ name = 'sumun-net1c-d4'; user = 'NT AUTHORITY\SYSTEM'; kind = 'file' }
)
try {
  foreach ($c in $cases) {
    $short = $c.name.Substring($c.name.Length - 2)
    if ($c.kind -eq 'inline') {
      $arg = '/c whoami > "' + $dirs.wintemp + '\who-' + $short + '.txt" 2>&1 & whoami > "' + $dirs.progdata + '\who-' + $short + '.txt" 2>&1'
    } else {
      $arg = '/c "' + $dirs.wintemp + '\run.cmd" & "' + $dirs.progdata + '\run.cmd"'
    }
    $act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $arg
    $pr = New-ScheduledTaskPrincipal -UserId $c.user -LogonType ServiceAccount
    $reg = $null
    try { $reg = Register-ScheduledTask -TaskName $c.name -Action $act -Principal $pr -Force -ErrorAction Stop } catch { $lines.Add("$short register_error=" + ($_.Exception.Message -replace '\s+', ' ')); continue }
    $lines.Add("$short principal=" + $reg.Principal.UserId + " logon=" + $reg.Principal.LogonType + " kind=" + $c.kind)
    $before = Get-Date
    Start-ScheduledTask -TaskName $c.name
    $deadline = (Get-Date).AddSeconds(30)
    do {
      Start-Sleep -Milliseconds 500
      $t = Get-ScheduledTask -TaskName $c.name
      $i = Get-ScheduledTaskInfo -TaskName $c.name
    } while ((Get-Date) -lt $deadline -and ($t.State -eq 'Running' -or $i.LastRunTime -lt $before.AddSeconds(-2)))
    $lines.Add("$short state=$($t.State) result=$($i.LastTaskResult) ran_after_start=$($i.LastRunTime -ge $before.AddSeconds(-2))")
    foreach ($k in $dirs.Keys) {
      $fs = Get-ChildItem $dirs[$k] -Filter 'who-*.txt' -ErrorAction SilentlyContinue | Where-Object { $_.Name -in @("who-$short.txt", 'who-cmdfile.txt') }
      $txt = ($fs | ForEach-Object { $_.Name + ':' + ((Get-Content $_.FullName -ErrorAction SilentlyContinue) -join ' ').Trim() }) -join ' ; '
      $lines.Add("$short $k files=" + $(if ($txt) { $txt } else { '(없음)' }))
      Remove-Item (Join-Path $dirs[$k] 'who-cmdfile.txt') -ErrorAction SilentlyContinue
    }
    Unregister-ScheduledTask -TaskName $c.name -Confirm:$false -ErrorAction SilentlyContinue
  }
  # 작업 스케줄러 운영 기록(켜져 있으면): 이 작업들의 사건 번호·결과 코드
  try {
    $ev = Get-WinEvent -LogName 'Microsoft-Windows-TaskScheduler/Operational' -MaxEvents 400 -ErrorAction Stop |
      Where-Object { $_.Message -match 'sumun-net1c-d' }
    $lines.Add("taskscheduler_log_events=" + (($ev | Sort-Object TimeCreated | ForEach-Object {
      $n = if ($_.Message -match 'sumun-net1c-(d\d)') { $Matches[1] } else { '?' }
      $code = if ($_.Message -match '(?:return code|반환 코드|결과 코드)\D*(\d+)') { ":" + $Matches[1] } else { '' }
      "$n#$($_.Id)$code" }) -join ','))
  } catch { $m = $_.Exception.Message -replace '\s+', ' '; $lines.Add("taskscheduler_log=" + $m.Substring(0, [Math]::Min(80, $m.Length))) }
} finally {
  foreach ($c in $cases) { Unregister-ScheduledTask -TaskName $c.name -Confirm:$false -ErrorAction SilentlyContinue }
  foreach ($d in $dirs.Values) { Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue }
}
$left = @($cases | Where-Object { Get-ScheduledTask -TaskName $_.name -ErrorAction SilentlyContinue }).Count
$dirLeft = @($dirs.Values | Where-Object { Test-Path $_ }).Count
$lines.Add("cleanup tasks_left=$left dirs_left=$dirLeft")
$text = $lines -join "`r`n"
$text = $text -replace [regex]::Escape($env:USERNAME), '<user>' -replace [regex]::Escape($env:COMPUTERNAME), '<pc>'
Set-Content -Encoding utf8 $out $text
Write-Output $text
