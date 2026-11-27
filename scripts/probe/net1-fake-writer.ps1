# NET-1 실측 E729·E730 — 일반 권한. 관리자 ETW 세션이 도는 동안, DNS-Client·Kernel-Network 공급자 GUID로
# 표식이 든 가짜 이벤트를 쓴다(.NET EventProvider). 세션이 이것을 진짜와 구별 없이 받는지 보려는 것(net-cases N25①).
# 바꾸는 것: %TEMP%\sumun-net1-writer.txt(이 프로세스 PID — net1-etw.ps1이 읽고 지움). 그 밖에 없음.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/net1-fake-writer.ps1
param([int]$Seconds = 45)

Add-Type -AssemblyName System.Core
$dnsGuid = [Guid]'1C95126E-7EEA-49A9-A3FE-A378B03DDB4D'   # Microsoft-Windows-DNS-Client
$knGuid  = [Guid]'7DD42A49-5329-4832-8DFD-43D979153A88'   # Microsoft-Windows-Kernel-Network
$dns = New-Object System.Diagnostics.Eventing.EventProvider $dnsGuid
# 95788b9 판본에서 Kernel-Network GUID 등록이 "Access is denied" → 실패를 기록하고 DNS만 계속 쓴다
$kn = $null; $knError = ''
try { $kn = New-Object System.Diagnostics.Eventing.EventProvider $knGuid } catch { $knError = $_.Exception.InnerException.Message }
"$PID" | Set-Content -Encoding ascii (Join-Path $env:TEMP 'sumun-net1-writer.txt')

# EventDescriptor(id, version, channel, level, opcode, task, keywords)
$dDesc = New-Object System.Diagnostics.Eventing.EventDescriptor 3008, 0, 16, 4, 0, 0, 0       # DNS "질의 끝남" 모양
$kDesc = New-Object System.Diagnostics.Eventing.EventDescriptor 11, 0, 16, 4, 0, 0, 0x10      # TCP 받음 IPv4 모양
# 가짜 받음: 내용 PID 4242, size 123456789, daddr 192.0.2.77(첫 바이트가 낮은 자리), dport 80(뒤집힘)
$daddr = [uint32](192 + (0 -shl 8) + (2 -shl 16)) + [uint32]77 * 16777216

$enabledD = 0; $enabledK = 0; $okD = 0; $okK = 0; $okM = 0
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  if ($dns.IsEnabled()) {
    $enabledD++
    if ($dns.WriteEvent([ref]$dDesc, [object[]]@('sumun-fake.example', [uint32]1, [uint64]0, [uint32]0, '192.0.2.66;'))) { $okD++ }
    if ($dns.WriteMessageEvent('sumun-fake-msg', 4, 0)) { $okM++ }
  }
  if ($kn -and $kn.IsEnabled()) {
    $enabledK++
    if ($kn.WriteEvent([ref]$kDesc, [object[]]@([uint32]4242, [uint32]123456789, $daddr, [uint32]0, [uint16]0x5000, [uint16]0x0100, [uint32]0, [uint64]0))) { $okK++ }
  }
  Start-Sleep -Milliseconds 500
}
$dns.Dispose(); if ($kn) { $kn.Dispose() }
"writer_pid=$PID seconds=$Seconds"
"dns_enabled_ticks=$enabledD dns_write_ok=$okD dns_msg_ok=$okM"
"kn_register_error=$knError kn_enabled_ticks=$enabledK kn_write_ok=$okK"
