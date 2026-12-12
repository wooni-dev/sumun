# NET 검토(새 컨텍스트) — 일반 권한. 디버그 수집기(기록 재생)의 받아들이기 고리가, 신원 모름(SQOS 익명) 자리 8개가 찬 뒤
# 익명 연결을 계속 열고 닫으면(연결마다 최대 500ms 기다림 — pipe_server.rs attach_soon) 신원 있는 정상 클라이언트의 첫 줄(판 줄)이 늦어지는지 잰다.
# 앱은 5초 동안 바이트가 없으면 끊는다(net_client.rs STALL). 바꾸는 것: %TEMP%\sumun-review-dos\ (끝에 지움). 수집기 프로세스는 끝에 끝낸다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/net-report-review/accept-flood.ps1
param([int]$FloodSeconds = 12, [int]$Probes = 6, [int]$Workers = 4)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$exe = Join-Path $root 'target\debug\sumun-collector.exe'
$dir = Join-Path $env:TEMP 'sumun-review-dos'
New-Item -ItemType Directory -Force $dir | Out-Null
$replay = Join-Path $dir 'empty.jsonl'
Set-Content -Path $replay -Value '' -Encoding ascii
$pipe = '\\.\pipe\sumun-review-dos-' + $PID

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Diagnostics;
public static class P {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadFile(IntPtr h, byte[] b, uint n, out uint r, IntPtr o);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WaitNamedPipeW(string n, uint ms);
  const uint GENERIC_READ = 0x80000000, OPEN_EXISTING = 3, SQOS = 0x00100000;
  const uint ANON = 0x0, IDENT = 0x00010000;
  public static IntPtr Open(string n, bool anon) {
    for (int i = 0; i < 200; i++) {
      IntPtr h = CreateFileW(n, GENERIC_READ, 0, IntPtr.Zero, OPEN_EXISTING, SQOS | (anon ? ANON : IDENT), IntPtr.Zero);
      if (h != new IntPtr(-1)) return h;
      int e = Marshal.GetLastWin32Error();
      if (e == 231) { WaitNamedPipeW(n, 50); continue; }
      if (e == 2) { Thread.Sleep(50); continue; }
      return IntPtr.Zero;
    }
    return IntPtr.Zero;
  }
  // 첫 바이트까지 ms(실패 -1)
  public static long FirstByteMs(string n, bool anon, out IntPtr h) {
    var sw = Stopwatch.StartNew();
    h = Open(n, anon);
    if (h == IntPtr.Zero) return -1;
    var b = new byte[64]; uint r;
    if (!ReadFile(h, b, (uint)b.Length, out r, IntPtr.Zero) || r == 0) return -1;
    return sw.ElapsedMilliseconds;
  }
  public static volatile bool stop;
  public static int flooded;
  public static void Flood(string n) {
    while (!stop) {
      IntPtr h = Open(n, true);
      if (h != IntPtr.Zero) { CloseHandle(h); Interlocked.Increment(ref flooded); }
    }
  }
}
'@

$col = Start-Process -FilePath $exe -ArgumentList "--pipe=$pipe", "--replay=$replay" -PassThru -WindowStyle Hidden
try {
  Start-Sleep -Milliseconds 800
  $base = @()
  for ($i = 0; $i -lt 3; $i++) { $h = [IntPtr]::Zero; $base += [P]::FirstByteMs($pipe, $false, [ref]$h); [P]::CloseHandle($h) | Out-Null; Start-Sleep -Milliseconds 200 }
  "baseline_ident_first_byte_ms=$($base -join ',')"
  # 익명 자리 8개 채우기(쥐고 있음)
  $held = @()
  for ($i = 0; $i -lt 8; $i++) { $h = [IntPtr]::Zero; $ms = [P]::FirstByteMs($pipe, $true, [ref]$h); $held += $h; if ($ms -lt 0) { "hold_$i=fail" } }
  "held_anonymous=$($held.Count)"
  # 익명 연결을 여는·닫는 일꾼 넷(runspace — 같은 프로세스라 [P] 형을 함께 씀)
  $jobs = @()
  for ($t = 0; $t -lt $Workers; $t++) {
    $ps = [PowerShell]::Create()
    [void]$ps.AddScript("param(`$n) [P]::Flood(`$n)").AddArgument($pipe)
    $jobs += @{ ps = $ps; ar = $ps.BeginInvoke() }
  }
  Start-Sleep -Milliseconds 1500
  $res = @()
  $end = (Get-Date).AddSeconds($FloodSeconds)
  for ($i = 0; $i -lt $Probes -and (Get-Date) -lt $end; $i++) {
    $h = [IntPtr]::Zero
    $res += [P]::FirstByteMs($pipe, $false, [ref]$h)
    if ($h -ne [IntPtr]::Zero) { [P]::CloseHandle($h) | Out-Null }
  }
  "flood_ident_first_byte_ms=$($res -join ',')"
  "over_5000ms=$(@($res | Where-Object { $_ -gt 5000 -or $_ -lt 0 }).Count) of $($res.Count)"
  [P]::stop = $true
  foreach ($j in $jobs) { try { $j.ps.EndInvoke($j.ar) } catch {}; $j.ps.Dispose() }
  "flood_connections=$([P]::flooded)"
} finally {
  [P]::stop = $true
  foreach ($h in $held) { if ($h -ne [IntPtr]::Zero) { [P]::CloseHandle($h) | Out-Null } }
  if ($col -and -not $col.HasExited) { Stop-Process -Id $col.Id -Force }
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  "collector_exited=$((Get-Process -Id $col.Id -ErrorAction SilentlyContinue) -eq $null)"
}
