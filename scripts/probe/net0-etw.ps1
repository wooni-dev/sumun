# NET-0 실측 E726~E728 — 관리자 PowerShell에서 사용자가 실행한다.
# Windows 내장 기록(ETW) Microsoft-Windows-Kernel-Network(프로그램별 TCP·UDP 송수신 크기)와
# Microsoft-Windows-DNS-Client(찾은 이름)를 15초 동안 %TEMP%의 .etl 파일에 기록하고, 그 사이 curl 1회.
# 바꾸는 것: 15초짜리 기록 세션 하나(끝나면 멈춤), %TEMP%\sumun-net0.* 파일. 설정·드라이버·프록시는 건드리지 않음.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net0-etw.ps1
param([int]$Seconds = 15)

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다(ETW 기록 세션)."; exit 2 }

$base = Join-Path $env:TEMP 'sumun-net0'
$etl = "$base.etl"; $pf = "$base-providers.txt"; $out = "$base-result.txt"; $curlOut = "$base-curl.txt"
Remove-Item $etl, $out, $curlOut -ErrorAction SilentlyContinue
# 0x30 = IPv4·IPv6 키워드, 수준 0x5(자세히)
@(
  '"Microsoft-Windows-Kernel-Network" 0x30 0x5'
  '"Microsoft-Windows-DNS-Client" 0xffffffffffffffff 0x5'
) | Set-Content -Encoding ascii $pf

logman stop sumun-net0 -ets 2>$null | Out-Null
logman create trace sumun-net0 -pf $pf -o $etl -ets | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Output "logman 시작 실패: $LASTEXITCODE"; exit 3 }
$started = Get-Date
try {
  Start-Sleep -Seconds 2
  # 프록시 없이 curl 1회 — 이 PID의 기록을 찾는다(E726). 이름 찾기가 DNS-Client에 남는지(E727)
  # 인자는 문자열 하나로(배열이면 Start-Process가 공백에서 나눠 -w 값이 깨짐 — 1회차 결함)
  $p = Start-Process curl.exe -ArgumentList '-s -o NUL --noproxy * -w "%{size_download} %{remote_ip}" http://example.com/?sumun-net0' `
       -RedirectStandardOutput $curlOut -NoNewWindow -PassThru -Wait
  $curlPid = $p.Id
  $rest = $Seconds - ((Get-Date) - $started).TotalSeconds
  if ($rest -gt 0) { Start-Sleep -Seconds ([int][math]::Ceiling($rest)) }
} finally {
  logman stop sumun-net0 -ets | Out-Null
}
$curlInfo = (Get-Content $curlOut -Raw).Trim() -split ' '
$curlSize = [int64]$curlInfo[0]; $curlIp = $curlInfo[1]

function Get-Data($e) {
  $h = @{}
  foreach ($d in ([xml]$e.ToXml()).Event.EventData.Data) { $h[$d.Name] = $d.'#text' }
  return $h
}

# IPv4 주소는 숫자(첫 바이트가 낮은 자리), 포트는 바이트가 뒤집혀 기록됨(1회차에서 example.com 주소·80으로 대조)
function Format-Addr($v) {
  if ($v -match '^\d+$') { return (([BitConverter]::GetBytes([uint32]$v)) -join '.') }
  return $v
}
function Format-Port($v) {
  if ($v -match '^\d+$') { $b = [BitConverter]::GetBytes([uint16]$v); return [BitConverter]::ToUInt16(@($b[1], $b[0]), 0) }
  return $v
}

$events = Get-WinEvent -Path $etl -Oldest -ErrorAction SilentlyContinue
$net = $events | Where-Object { $_.ProviderName -eq 'Microsoft-Windows-Kernel-Network' }
$dns = $events | Where-Object { $_.ProviderName -eq 'Microsoft-Windows-DNS-Client' }

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("seconds=$Seconds curl_pid=$curlPid curl_size_download=$curlSize curl_remote_ip=$curlIp")
$lines.Add("net_events=$($net.Count) dns_events=$($dns.Count)")
$lines.Add("--- Kernel-Network 이벤트 Id별 수")
$net | Group-Object Id | Sort-Object Name | ForEach-Object { $lines.Add("id=$($_.Name) count=$($_.Count)") }

# curl PID의 이벤트(E726) — 필드 이름을 그대로 보여 준다(첫 3개)
$curlEv = @($net | Where-Object { (Get-Data $_)['PID'] -eq "$curlPid" })
$recv = 0; $sent = 0; $dests = @{}
foreach ($e in $curlEv) {
  $d = Get-Data $e
  $size = [int64]$d['size']
  if ($e.Id -in 11, 27, 43, 59) { $recv += $size } elseif ($e.Id -in 10, 26, 42, 58) { $sent += $size }
  if ($d['daddr']) { $dests["$(Format-Addr $d['daddr']):$(Format-Port $d['dport'])"] = 1 }
}
$lines.Add("--- curl PID 이벤트: count=$($curlEv.Count) recv_sum=$recv sent_sum=$sent daddr=$($dests.Keys -join ',')")
$curlEv | Select-Object -First 3 | ForEach-Object {
  $d = Get-Data $_; $lines.Add("id=$($_.Id) " + (($d.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' '))
}

# 프로그램 수(E728) — PID를 이름으로(끝난 프로세스는 pid로)
$pids = $net | ForEach-Object { (Get-Data $_)['PID'] } | Sort-Object -Unique
$names = @{}; Get-Process | ForEach-Object { $names["$($_.Id)"] = $_.ProcessName }
$lines.Add("--- 프로그램(PID) 수=$($pids.Count): " + (($pids | ForEach-Object { if ($names[$_]) { $names[$_] } else { "pid$_" } }) -join ', '))
# 프로그램별 보낸·받은 합과 상대 수(화면에 보일 모양 미리 보기)
$lines.Add("--- 프로그램별(이름 pid 보냄 받음 상대수)")
$net | Group-Object { (Get-Data $_)['PID'] } | ForEach-Object {
  $s = 0; $r = 0; $peer = @{}
  foreach ($e in $_.Group) {
    $d = Get-Data $e; $size = [int64]$d['size']
    if ($e.Id -in 11, 27, 43, 59) { $r += $size } elseif ($e.Id -in 10, 26, 42, 58) { $s += $size }
    if ($d['daddr']) { $peer[(Format-Addr $d['daddr'])] = 1 }
  }
  $nm = if ($names[$_.Name]) { $names[$_.Name] } else { "pid$($_.Name)" }
  [pscustomobject]@{ n = $nm; p = $_.Name; s = $s; r = $r; c = $peer.Count }
} | Sort-Object r -Descending | ForEach-Object { $lines.Add("{0} {1} sent={2} recv={3} peers={4}" -f $_.n, $_.p, $_.s, $_.r, $_.c) }

# DNS(E727)
$lines.Add("--- DNS-Client Id별 수")
$dns | Group-Object Id | Sort-Object Name | ForEach-Object { $lines.Add("id=$($_.Name) count=$($_.Count)") }
$ex = @($dns | Where-Object { (Get-Data $_)['QueryName'] -like '*example.com*' })
$lines.Add("--- example.com DNS 이벤트 count=$($ex.Count)")
$ex | Where-Object { $_.Id -eq 3008 -or $_.Id -eq 3020 } | Select-Object -First 4 | ForEach-Object {
  $d = Get-Data $_; $lines.Add("id=$($_.Id) pid=$($_.ProcessId) QueryName=$($d['QueryName']) QueryResults=$($d['QueryResults'])")
}

$lines | Set-Content -Encoding utf8 $out
$lines
Write-Output ""
Write-Output "결과 파일: $out (Claude가 이 파일을 읽습니다)"
