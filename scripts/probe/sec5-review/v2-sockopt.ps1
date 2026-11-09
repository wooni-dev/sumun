# [SEC-5 검토] 소켓 옵션을 바꿔 bind/listen 해 본다(같은 사용자). 접속이 오면 FAKE로 답한다.
# 사용: powershell -NoProfile -File v2-sockopt.ps1 -Port 60000 -Mode reuse|exclusive|plain -Addr ::1 [-DualMode] [-Seconds 6]
param([int]$Port, [string]$Mode = 'plain', [string]$Addr = '::1', [switch]$DualMode, [int]$Seconds = 6)
$ip = [System.Net.IPAddress]::Parse($Addr)
$s = New-Object System.Net.Sockets.Socket($ip.AddressFamily, [System.Net.Sockets.SocketType]::Stream, [System.Net.Sockets.ProtocolType]::Tcp)
try {
  if ($ip.AddressFamily -eq 'InterNetworkV6') { $s.DualMode = [bool]$DualMode }
  if ($Mode -eq 'reuse') { $s.SetSocketOption([System.Net.Sockets.SocketOptionLevel]::Socket, [System.Net.Sockets.SocketOptionName]::ReuseAddress, $true) }
  if ($Mode -eq 'exclusive') { $s.ExclusiveAddressUse = $true }
  $s.Bind((New-Object System.Net.IPEndPoint($ip, $Port)))
  $s.Listen(16)
  [Console]::Out.WriteLine("BOUND"); [Console]::Out.Flush()
} catch {
  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
  [Console]::Out.WriteLine("FAIL $($e.SocketErrorCode)"); [Console]::Out.Flush()
  exit 1
}
$deadline = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $deadline) {
  if ($s.Poll(100000, [System.Net.Sockets.SelectMode]::SelectRead)) {
    $c = $s.Accept()
    [void]$c.Send([Text.Encoding]::ASCII.GetBytes("FAKE")); $c.Shutdown('Both'); $c.Close()
  }
}
$s.Close()
