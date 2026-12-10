# NET-3h 실측 E821 — 관리자 PowerShell에서 실행(사용자 확인 뒤). 실제 클라이언트(O31): 디버그 수집기 --etw가 계정 출처(세션 길)로
# 이 계정 앱(식별 수준 파이프 클라이언트)에 실제 연결 줄을 보내는가 — NET-6 E797 B의 앞 단계.
# - curl.exe --noproxy * http://example.com 을 몇 번 돌리고, 받은 Kernel-Network 줄 중 curl PID 줄 수를 셈
# - 받은 줄에 SessionID 칸 0(U24), 정리(수집기 세션·프로세스 0)
# PC를 잠깐 바꾸는 것: ETW 세션 sumun-collector-dbg-*(수집기가 만들고 클라이언트가 떠나면 닫음), 수집기 프로세스. 끝에 남은 것을 출력(N38).
# 결과에 사용자 이름·SID·주소를 내지 않는다(N40 — 수만 셈).
# 먼저 하는 일(일반 PowerShell): cargo build --bin sumun-collector  (target\debug\sumun-collector.exe)
# 결과: %TEMP%\sumun-net3h-result.txt(Claude가 읽고 지움)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3h-real.ps1
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$out = Join-Path $env:TEMP 'sumun-net3h-result.txt'
$lines = New-Object System.Collections.Generic.List[string]
$exe = Join-Path $root 'target\debug\sumun-collector.exe'
if (-not (Test-Path $exe)) { "E821 skipped (target\debug\sumun-collector.exe 없음 — 먼저 cargo build --bin sumun-collector)" | Tee-Object -FilePath $out; exit 3 }
$lines.Add("E821 exe_time=" + (Get-Item $exe).LastWriteTimeUtc.ToString('s'))
$short = "sumun-net3h-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
$col = Start-Process -FilePath $exe -ArgumentList @('--etw', "--pipe=\\.\pipe\$short") -PassThru -WindowStyle Hidden
$curlPids = New-Object System.Collections.Generic.List[int]
try {
  $cl = New-Object System.IO.Pipes.NamedPipeClientStream('.', $short, [System.IO.Pipes.PipeDirection]::In, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification)
  $cl.Connect(10000)
  $rd = New-Object System.IO.StreamReader($cl)
  $got = New-Object System.Collections.Generic.List[string]
  $pending = $null
  $end = (Get-Date).AddSeconds(20)
  $nextCurl = (Get-Date).AddSeconds(4)
  $sessWhile = -1
  while ((Get-Date) -lt $end) {
    if ($null -eq $pending) { $pending = $rd.ReadLineAsync() }
    if ($pending.Wait(200)) { if ($null -ne $pending.Result) { $got.Add($pending.Result) }; $pending = $null }
    if ($curlPids.Count -lt 5 -and (Get-Date) -gt $nextCurl) {
      $p = Start-Process -FilePath 'curl.exe' -ArgumentList @('-s', '-o', 'NUL', '--noproxy', '*', 'http://example.com/?sumun-net3h') -PassThru -WindowStyle Hidden
      $curlPids.Add($p.Id)
      $nextCurl = (Get-Date).AddSeconds(2)
      if ($sessWhile -lt 0) { $sessWhile = @(logman query -ets | Select-String -SimpleMatch 'sumun-collector-dbg-').Count }
    }
  }
  $hello = ($got.Count -gt 0 -and $got[0] -eq '{"sumun_collector":1}')
  $status = @($got | Where-Object { $_ -like '{"lost":*' })
  $events = @($got | Where-Object { $_ -like '*"provider":*' })
  $net = @($events | Where-Object { $_ -like '*"provider":"Microsoft-Windows-Kernel-Network"*' })
  $curlNet = 0
  foreach ($l in $net) { foreach ($cp in $curlPids) { if ($l -like "*`"PID`":`"$cp`"*") { $curlNet++; break } } }
  $kp = @($events | Where-Object { $_ -like '*"provider":"Microsoft-Windows-Kernel-Process"*' })
  $curlStart = 0
  foreach ($l in $kp) { foreach ($cp in $curlPids) { if ($l -like "*`"ProcessID`":`"$cp`"*") { $curlStart++; break } } }
  $dns = @($events | Where-Object { $_ -like '*"provider":"Microsoft-Windows-DNS-Client"*' }).Count
  $sessionField = @($got | Where-Object { $_ -like '*SessionID*' }).Count
  $failed = @($got | Where-Object { $_ -like '{"collector_error"*' }).Count
  $lines.Add("E821 hello=$hello curl_runs=$($curlPids.Count) event_lines=$($events.Count) net_lines=$($net.Count) curl_net_lines=$curlNet curl_start_lines=$curlStart dns_lines=$dns sessionid_field_lines=$sessionField start_failed=$failed sessions_while_attached=$sessWhile")
  $lines.Add("E821 last_status=" + $(if ($status.Count) { $status[-1] } else { '-' }))
  $cl.Dispose()
  Start-Sleep -Seconds 5
  $lines.Add("E821 sessions_5s_after_client_left=$(@(logman query -ets | Select-String -SimpleMatch 'sumun-collector-dbg-').Count) collector_alive=$(-not $col.HasExited)")
} catch {
  $lines.Add("E821 error=" + ($_.Exception.Message -replace '\s+', ' '))
} finally {
  Stop-Process -Id $col.Id -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 1
$lines.Add("E821 left sumun_sessions=$(@(logman query -ets | Select-String -SimpleMatch 'sumun-').Count) collector_running=$([bool](Get-Process -Id $col.Id -ErrorAction SilentlyContinue))")
$lines | Set-Content -Encoding utf8 $out
$lines
