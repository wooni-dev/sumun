# NET-1 실측 E729~E733 — 관리자 PowerShell에서 실행(사용자 확인 뒤). net1-fake-writer.ps1(일반 권한)을 먼저 띄워 둔다.
# 하는 일:
#  ① Kernel-Network(0x30)·DNS-Client·Kernel-Process(0x10)를 15초 .etl 기록, 그 사이 curl 1회
#  ② 가짜 writer가 쓴 이벤트가 들어왔는지(E729·E730), curl의 프로세스 시작 이벤트 이름(E731)
#  ③ 임시 예약 작업 sumun-net1-ls(LOCAL SERVICE)로 logman을 한 번 돌리고 바로 지움(E732)
#  ④ logman 프로세스가 끝난 뒤에도 세션이 남는지(E733)
# 끝에 .etl·공급자·curl·writer PID·예약 작업 결과 파일을 지운다(net-cases N38). 결과에는 이 PC 주소를 내지 않는다(N40).
# 결과: %TEMP%\sumun-net1-result.txt(Claude가 읽고 지움)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net1-etw.ps1
param([int]$Seconds = 15)

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다(ETW 기록 세션)."; exit 2 }

$base = Join-Path $env:TEMP 'sumun-net1'
$etl = "$base.etl"; $pf = "$base-providers.txt"; $out = "$base-result.txt"; $curlOut = "$base-curl.txt"
$writerFile = Join-Path $env:TEMP 'sumun-net1-writer.txt'
$lsOut = 'C:\Windows\Temp\sumun-net1-ls.txt'
Remove-Item $etl, $out, $curlOut -ErrorAction SilentlyContinue
$lines = New-Object System.Collections.Generic.List[string]
$writerPid = if (Test-Path $writerFile) { (Get-Content $writerFile -Raw).Trim() } else { '' }
$lines.Add("writer_pid=$writerPid")

@(
  '"Microsoft-Windows-Kernel-Network" 0x30 0x5'
  '"Microsoft-Windows-DNS-Client" 0xffffffffffffffff 0x5'
  '"Microsoft-Windows-Kernel-Process" 0x10 0x5'
) | Set-Content -Encoding ascii $pf

# 같은 이름의 남의 세션은 멈추지 않는다(N23) — 있으면 다른 이름을 쓴다
$name = 'sumun-net1'
logman query $name -ets *> $null
if ($LASTEXITCODE -eq 0) { $name = "sumun-net1-$PID" }
logman create trace $name -pf $pf -o $etl -ets | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Output "logman 시작 실패: $LASTEXITCODE"; exit 3 }
# E733: logman 프로세스는 이미 끝났다 — 세션이 남았나
$alive = [bool](logman query -ets | Select-String -SimpleMatch $name)
$lines.Add("E733 session_name=$name session_alive_after_logman_exit=$alive")
$started = Get-Date
try {
  Start-Sleep -Seconds 2
  $p = Start-Process curl.exe -ArgumentList '-s -o NUL --noproxy * -w "%{size_download}" http://example.com/?sumun-net1' `
       -RedirectStandardOutput $curlOut -NoNewWindow -PassThru -Wait
  $curlPid = $p.Id
  $rest = $Seconds - ((Get-Date) - $started).TotalSeconds
  if ($rest -gt 0) { Start-Sleep -Seconds ([int][math]::Ceiling($rest)) }
} finally {
  logman stop $name -ets | Out-Null
}
$lines.Add("curl_pid=$curlPid curl_size_download=$((Get-Content $curlOut -Raw).Trim())")

function Get-Data($e) {
  $h = @{}
  foreach ($d in ([xml]$e.ToXml()).Event.EventData.Data) { $h[$d.Name] = $d.'#text' }
  return $h
}
$events = @(Get-WinEvent -Path $etl -Oldest -ErrorAction SilentlyContinue)
$byProv = $events | Group-Object ProviderName
foreach ($g in $byProv) { $lines.Add("provider=$($g.Name) events=$($g.Count)") }

# E729: DNS-Client 이름으로 온 가짜(머리 ProcessId = writer, 또는 표식 글자)
$fakeD = @($events | Where-Object { $_.ProviderName -eq 'Microsoft-Windows-DNS-Client' -and
  ("$($_.ProcessId)" -eq $writerPid -or $_.ToXml() -match 'sumun-fake') })
$lines.Add("E729 dns_fake_events=$($fakeD.Count)")
$fakeD | Select-Object -First 3 | ForEach-Object {
  $d = Get-Data $_
  $lines.Add("  id=$($_.Id) header_pid=$($_.ProcessId) QueryName=$($d['QueryName']) QueryResults=$($d['QueryResults']) msg=$($_.Message -replace '\s+', ' ')")
}

# E730: Kernel-Network 이름으로 온 가짜(머리 ProcessId = writer, 또는 내용 size 123456789·PID 4242)
$kn = @($events | Where-Object { $_.ProviderName -eq 'Microsoft-Windows-Kernel-Network' })
$fakeK = @($kn | Where-Object { $d = Get-Data $_; "$($_.ProcessId)" -eq $writerPid -or $d['size'] -eq '123456789' -or $d['PID'] -eq '4242' })
$lines.Add("E730 kn_fake_events=$($fakeK.Count)")
$fakeK | Select-Object -First 3 | ForEach-Object {
  $d = Get-Data $_
  $lines.Add("  id=$($_.Id) header_pid=$($_.ProcessId) content_PID=$($d['PID']) size=$($d['size']) daddr=$($d['daddr'])")
}
# 진짜 Kernel-Network 이벤트의 머리 PID와 내용 PID(N25② 판정 규칙의 재료)
$curlKn = @($kn | Where-Object { (Get-Data $_)['PID'] -eq "$curlPid" })
$lines.Add("curl_kn_events=$($curlKn.Count) header_pids=" + (($curlKn | ForEach-Object { $_.ProcessId } | Sort-Object -Unique) -join ','))
$hdrSame = @($kn | Where-Object { "$($_.ProcessId)" -eq (Get-Data $_)['PID'] }).Count
$lines.Add("kn_header_pid_equals_content_pid=$hdrSame of $($kn.Count)")

# E731: curl의 프로세스 시작 이벤트
$kp = @($events | Where-Object { $_.ProviderName -eq 'Microsoft-Windows-Kernel-Process' })
$curlStart = @($kp | Where-Object { $_.Id -eq 1 -and (Get-Data $_)['ProcessID'] -eq "$curlPid" })
$lines.Add("E731 kp_events=$($kp.Count) kp_start_events=$(@($kp | Where-Object Id -eq 1).Count) curl_start_events=$($curlStart.Count)")
$curlStart | Select-Object -First 1 | ForEach-Object { $lines.Add("  ImageName=$((Get-Data $_)['ImageName'])") }

# E732: LOCAL SERVICE 계정으로 ETW 세션(임시 예약 작업 — 끝나면 지움)
$task = 'sumun-net1-ls'
Remove-Item $lsOut -ErrorAction SilentlyContinue
try {
  $cmd = "/c whoami > $lsOut 2>&1 & logman create trace sumun-net1-ls -p Microsoft-Windows-Kernel-Network -rt -ets >> $lsOut 2>&1 & logman stop sumun-net1-ls -ets >> $lsOut 2>&1"
  $act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $cmd
  $pr = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCALSERVICE' -LogonType ServiceAccount
  Register-ScheduledTask -TaskName $task -Action $act -Principal $pr -Force | Out-Null
  Start-ScheduledTask -TaskName $task
  $deadline = (Get-Date).AddSeconds(30)
  do { Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $deadline -and (Get-ScheduledTask -TaskName $task).State -eq 'Running')
  Start-Sleep -Seconds 1
  $ls = if (Test-Path $lsOut) { (Get-Content $lsOut) -join ' | ' } else { '(결과 파일 없음)' }
  $lines.Add("E732 local_service: $ls")
} finally {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  logman stop sumun-net1-ls -ets *> $null
  Remove-Item $lsOut -ErrorAction SilentlyContinue
}
$lines.Add("cleanup task_left=$([bool](Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) sessions_left=" +
  [bool](logman query -ets | Select-String -SimpleMatch 'sumun-net1'))

# 정리(N38): 결과 파일만 남긴다
Remove-Item $etl, $pf, $curlOut, $writerFile -ErrorAction SilentlyContinue
$lines | Set-Content -Encoding utf8 $out
$lines
