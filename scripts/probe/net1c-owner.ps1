# NET-1c 실측 E752~E755 — 관리자 PowerShell에서 실행(사용자 확인 뒤). 계정 출처(결정 D-B1)를 고르기 위한 관리자 실측.
# E752: LOCAL SERVICE 계정(예약 작업 — NET-1b와 같은 방식)이 다른 프로세스를 열어 토큰의 계정을 읽을 수 있는가(프로세스 수를 계정 종류별로 셈)
# E753: LOCAL SERVICE가 "NT Kernel Logger"(커널 프로세스 이벤트 — 사용자 SID 칸이 있다고 알려짐)를 켤 수 있는가, 켜지면 시작·기존 프로세스 줄의 사용자 SID 칸이 무엇인가
# E754: 디버그 수집기 --etw(관리자 — 실제 ETW 세션이 열림)에 식별 수준 클라이언트가 붙으면 판 줄·상태 줄을 받고, 떠나면 5초 안에 그 세션이 사라지는가(D5·B18)
# E755: 정리 — 예약 작업·임시 폴더·sumun 세션 0
# PC를 잠깐 바꾸는 것: 예약 작업 sumun-net1c, 임시 폴더 C:\Windows\Temp\sumun-net1c-<난수>(LOCAL SERVICE 수정 권한), ETW 세션(NT Kernel Logger 4초, 수집기 세션).
# 끝에 모두 지우고 남은 것을 출력한다(N38). 결과에 사용자 이름·SID·이 PC 주소를 내지 않는다(N40 — SID는 USER·SYSTEM·OTHER로 셈).
# 먼저 하는 일(일반 PowerShell): cargo build --bin sumun-collector  (target\debug\sumun-collector.exe — 없으면 E754는 건너뜀)
# 결과: %TEMP%\sumun-net1c-result.txt(Claude가 읽고 지움)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net1c-owner.ps1
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$out = Join-Path $env:TEMP 'sumun-net1c-result.txt'
$lines = New-Object System.Collections.Generic.List[string]
$task = 'sumun-net1c'
$userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$dir = Join-Path 'C:\Windows\Temp' ("sumun-net1c-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $dir | Out-Null
icacls $dir /grant '*S-1-5-19:(OI)(CI)M' | Out-Null
Set-Content -Encoding ascii (Join-Path $dir 'user.txt') $userSid
# 남이 이미 켜 둔 커널 로거면 끄지 않는다(N23)
$klogBefore = [bool](logman query -ets | Select-String -SimpleMatch 'NT Kernel Logger')
$lines.Add("premise kernel_logger_running_before=$klogBefore")

# LOCAL SERVICE가 돌릴 스크립트(결과는 out.txt, 마지막 줄 done)
$ls = @'
param([string]$Dir)
$out = Join-Path $Dir 'out.txt'
$userSid = (Get-Content (Join-Path $Dir 'user.txt')).Trim()
function W($s) { Add-Content -Encoding utf8 $out $s }
W ("account=" + [Security.Principal.WindowsIdentity]::GetCurrent().Name)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class O {
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(IntPtr t, int c, IntPtr b, int l, out int r);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr s);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr h);
  public static string Owner(uint pid) {
    IntPtr p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return "!open";
    IntPtr t;
    if (!OpenProcessToken(p, 0x8, out t)) { CloseHandle(p); return "!token"; }
    IntPtr b = Marshal.AllocHGlobal(512); int r;
    string s = "!info";
    if (GetTokenInformation(t, 1, b, 512, out r)) {
      IntPtr str;
      if (ConvertSidToStringSidW(Marshal.ReadIntPtr(b), out str)) { s = Marshal.PtrToStringUni(str); LocalFree(str); }
    }
    Marshal.FreeHGlobal(b); CloseHandle(t); CloseHandle(p);
    return s;
  }
}
"@
$c = @{ total = 0; open_fail = 0; token_fail = 0; user = 0; system = 0; other = 0 }
foreach ($p in Get-Process) {
  if ($p.Id -eq 0 -or $p.Id -eq 4) { continue }
  $c.total++
  $o = [O]::Owner([uint32]$p.Id)
  switch -Regex ($o) {
    '^!open$' { $c.open_fail++; break }
    '^!(token|info)$' { $c.token_fail++; break }
    default {
      if ($o -eq $userSid) { $c.user++ }
      elseif ($o -match '^S-1-5-(18|19|20)$' -or $o -match '^S-1-5-(80|82|90|96)-') { $c.system++ }
      else { $c.other++ }
    }
  }
}
W ("E752 processes={0} open_fail={1} token_fail={2} owner_USER={3} owner_SYSTEM={4} owner_OTHER={5}" -f $c.total, $c.open_fail, $c.token_fail, $c.user, $c.system, $c.other)
# 사용자 프로세스(USER) 중 열린 것 — 주 관심: 0이면 LOCAL SERVICE로는 계정을 못 읽음
$etl = Join-Path $Dir 'k.etl'
$o = logman start "NT Kernel Logger" -p "Windows Kernel Trace" "(process)" -o $etl -ets 2>&1
$kexit = $LASTEXITCODE
W ("E753 kernel_logger_start_exit=$kexit msg=" + (($o | Select-Object -Last 1) -replace '\s+', ' '))
Set-Content -Encoding ascii (Join-Path $Dir 'klog-started.txt') 'x'
Start-Sleep -Seconds 4
# 이 스크립트가 켠 경우에만 끈다(남이 켜 둔 커널 로거는 건드리지 않음 — N23)
if ($kexit -eq 0) { logman stop "NT Kernel Logger" -ets *> $null }
if (Test-Path $etl) {
  $csv = Join-Path $Dir 'k.csv'
  tracerpt $etl -o $csv -of CSV -y *> $null
  if (Test-Path $csv) {
    $rows = Get-Content $csv
    $hdr = $rows | Where-Object { $_ -match '^\s*Process\s*,' -and $_ -match 'UserSID' } | Select-Object -First 1
    $kinds = @{}
    $n = 0
    foreach ($r in $rows) {
      if ($r -notmatch '^\s*Process\s*,\s*(DCStart|Start)\s*,') { continue }
      $n++
      if ($r -match [regex]::Escape($userSid)) { $k = 'USER_SID' }
      elseif ($r -match ',\s*S-1-5-(18|19|20)\s*,') { $k = 'SYSTEM_SID' }
      elseif ($r -match ',\s*S-1-5-') { $k = 'OTHER_SID' }
      elseif ($r -match '\\') { $k = 'NAME_LIKE' }
      else { $k = 'NO_SID' }
      $kinds[$k] = 1 + [int]$kinds[$k]
    }
    W ("E753 csv_header_has_UserSID=" + [bool]$hdr + " process_start_or_dcstart_rows=$n kinds=" + (($kinds.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name):$($_.Value)" }) -join ','))
  } else { W "E753 tracerpt_csv=none" }
} else { W "E753 etl=none" }
W "done"
'@
Set-Content -Encoding utf8 (Join-Path $dir 'ls.ps1') $ls

$outTxt = Join-Path $dir 'out.txt'
try {
  # 2회차(c0bc88a 뒤): 1회차에 powershell.exe를 바로 돌린 작업은 결과 0인데 out.txt가 없었다 → NET-1b처럼 cmd로 감싸 계정·PowerShell 출력·종료 코드를 남긴다
  $runCmd = "@echo off`r`nwhoami > `"$dir\who.txt`" 2>&1`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$dir\ls.ps1`" -Dir `"$dir`" > `"$dir\ps-out.txt`" 2>&1`r`necho exit=%errorlevel%>> `"$dir\ps-out.txt`"`r`n"
  Set-Content -Encoding ascii (Join-Path $dir 'run.cmd') $runCmd
  $act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$dir\run.cmd`""
  $pr = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCALSERVICE' -LogonType ServiceAccount
  # 3회차(진단 b5323d3 뒤): 기본 설정은 배터리일 때 시작하지 않음(DisallowStartIfOnBatteries) — 1·2회차는 노트북 배터리라 작업이 대기열(Queued)에만 있었다
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  $pwr = Get-CimInstance -Namespace root/wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1
  $lines.Add("power_online=" + $(if ($pwr) { $pwr.PowerOnline } else { 'unknown' }))
  Register-ScheduledTask -TaskName $task -Action $act -Principal $pr -Settings $set -Force | Out-Null
  Start-ScheduledTask -TaskName $task
  # 커널 로거가 도는 동안 짧은 프로세스 하나(사용자 계정 — 시작 줄이 생김)
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Test-Path (Join-Path $dir 'klog-started.txt'))) { Start-Sleep -Milliseconds 300 }
  & cmd.exe /c "ping -n 2 127.0.0.1 > nul"
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline) {
    if ((Test-Path $outTxt) -and ((Get-Content $outTxt -ErrorAction SilentlyContinue) -match '^done')) { break }
    Start-Sleep -Milliseconds 500
  }
  $info = Get-ScheduledTaskInfo -TaskName $task
  $lines.Add("task_state=$((Get-ScheduledTask -TaskName $task).State) task_last_result=$($info.LastTaskResult) ran=$($info.LastRunTime -gt (Get-Date).AddMinutes(-10))")
  # 계정 이름(서비스 계정 — 사용자 이름 아님)과 PowerShell 출력 앞 8줄(사용자 이름은 가림 — N40)
  $who = Join-Path $dir 'who.txt'
  $lines.Add("run_account=" + $(if (Test-Path $who) { ((Get-Content $who) -join ' ').Trim() } else { '(who.txt 없음)' }))
  $psOut = Join-Path $dir 'ps-out.txt'
  if (Test-Path $psOut) {
    Get-Content $psOut | Where-Object { $_.Trim() } | Select-Object -First 8 | ForEach-Object {
      $t = $_ -replace [regex]::Escape($env:USERNAME), '<user>' -replace [regex]::Escape($userSid), '<sid>'
      $lines.Add("ps_out: " + $t.Substring(0, [Math]::Min(200, $t.Length)))
    }
  } else { $lines.Add("ps_out: (ps-out.txt 없음)") }
  if (Test-Path $outTxt) { Get-Content $outTxt | ForEach-Object { $lines.Add($_) } } else { $lines.Add("E752 out.txt 없음 — 작업이 스크립트를 돌리지 못함") }
} finally {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  if (-not $klogBefore) { logman stop "NT Kernel Logger" -ets *> $null }
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
}

# E754: 디버그 수집기 --etw(관리자)
$exe = Join-Path $root 'target\debug\sumun-collector.exe'
if (Test-Path $exe) {
  $short = "sumun-net1c-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $col = Start-Process -FilePath $exe -ArgumentList @('--etw', "--pipe=\\.\pipe\$short") -PassThru -WindowStyle Hidden
  try {
    $cl = New-Object System.IO.Pipes.NamedPipeClientStream('.', $short, [System.IO.Pipes.PipeDirection]::In, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification)
    $cl.Connect(10000)
    $rd = New-Object System.IO.StreamReader($cl)
    $got = New-Object System.Collections.Generic.List[string]
    $pending = $null
    $curlDone = $false
    $sessWhile = -1
    $end = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $end) {
      if ($null -eq $pending) { $pending = $rd.ReadLineAsync() }
      if ($pending.Wait(300)) { if ($null -ne $pending.Result) { $got.Add($pending.Result) }; $pending = $null }
      if (-not $curlDone -and (Get-Date) -gt $end.AddSeconds(-8)) {
        & curl.exe -s -o NUL --noproxy '*' 'http://example.com/?sumun-net1c' | Out-Null
        $curlDone = $true
        $sessWhile = @(logman query -ets | Select-String -SimpleMatch 'sumun-collector-dbg-').Count
      }
    }
    $hello = ($got.Count -gt 0 -and $got[0] -eq '{"sumun_collector":1}')
    $status = @($got | Where-Object { $_ -like '{"lost":*' })
    $events = @($got | Where-Object { $_ -like '*"provider":*' -and $_ -notlike '{"sumun_collector"*' })
    $netEvents = @($events | Where-Object { $_ -like '*"provider":"Microsoft-Windows-Kernel-Network"*' })
    $failed = @($got | Where-Object { $_ -like '{"collector_error"*' })
    $lines.Add("E754 hello=$hello status_lines=$($status.Count) last_status=$(if ($status.Count) { $status[-1] } else { '-' }) event_lines=$($events.Count) net_event_lines=$($netEvents.Count) start_failed=$($failed.Count) sessions_while_attached=$sessWhile")
    $cl.Dispose()
    Start-Sleep -Seconds 5
    $after = @(logman query -ets | Select-String -SimpleMatch 'sumun-collector-dbg-').Count
    $lines.Add("E754 sessions_5s_after_client_left=$after collector_alive=$(-not $col.HasExited)")
  } catch {
    $lines.Add("E754 error=" + ($_.Exception.Message -replace '\s+', ' '))
  } finally {
    Stop-Process -Id $col.Id -Force -ErrorAction SilentlyContinue
  }
} else {
  $lines.Add("E754 skipped (target\debug\sumun-collector.exe 없음)")
}

# E755: 정리 확인
Start-Sleep -Seconds 1
$taskLeft = [bool](Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)
$sessLeft = @(logman query -ets | Select-String -SimpleMatch 'sumun-').Count
$klogLeft = [bool](logman query -ets | Select-String -SimpleMatch 'NT Kernel Logger')
$dirLeft = Test-Path $dir
$lines.Add("E755 task_left=$taskLeft sumun_sessions_left=$sessLeft kernel_logger_running=$klogLeft dir_left=$dirLeft")
$lines | Set-Content -Encoding utf8 $out
$lines
