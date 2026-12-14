# NET-9 검토(새 컨텍스트) — 일반 권한. 디버그 수집기(빈 재생 파일)에 대해:
#  A. 기준선: 신원 있는(SQOS 식별) 연결의 첫 바이트까지 ms
#  B. 자리 안 찬 익명 폭주(정상 클라이언트 없음): 수집기 스레드·핸들 수 최대와 폭주 뒤
#  C. 신원 있는 클라이언트 1개가 붙어 읽는 중 + 익명 자리 8개 쥠 + 익명 폭주: 붙은 클라이언트가 받는 줄 수(초당 — nudge 심장 박동),
#     폭주 중 새 신원 있는 연결의 첫 바이트 ms, 수집기 스레드·핸들 수
# 바꾸는 것: %TEMP%\sumun-net9-review-<무작위>\ (끝에 지움). 수집기 프로세스는 끝에 끝낸다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/net9-review/net9-probe.ps1
param([int]$FloodSeconds = 8, [int]$Workers = 4)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$exe = Join-Path $root 'target\debug\sumun-collector.exe'
$rand = -join ((48..57) + (97..102) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$dir = Join-Path $env:TEMP ('sumun-net9-review-' + $rand)
New-Item -ItemType Directory -Force $dir | Out-Null
$replay = Join-Path $dir 'empty.jsonl'
Set-Content -Path $replay -Value '' -Encoding ascii
$pipe = '\\.\pipe\sumun-net9rev-' + $rand

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Diagnostics;
public static class Q {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadFile(IntPtr h, byte[] b, uint n, out uint r, IntPtr o);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WaitNamedPipeW(string n, uint ms);
  const uint GENERIC_READ = 0x80000000, OPEN_EXISTING = 3, SQOS = 0x00100000;
  const uint ANON = 0x0, IDENT = 0x00010000;
  public static int busy;
  public static IntPtr Open(string n, bool anon) {
    for (int i = 0; i < 200; i++) {
      IntPtr h = CreateFileW(n, GENERIC_READ, 0, IntPtr.Zero, OPEN_EXISTING, SQOS | (anon ? ANON : IDENT), IntPtr.Zero);
      if (h != new IntPtr(-1)) return h;
      int e = Marshal.GetLastWin32Error();
      if (e == 231) { Interlocked.Increment(ref busy); WaitNamedPipeW(n, 50); continue; }
      if (e == 2) { Thread.Sleep(50); continue; }
      return IntPtr.Zero;
    }
    return IntPtr.Zero;
  }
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
  // 붙은 클라이언트가 받은 줄 수(줄바꿈 수)
  public static long lines;
  public static volatile bool readerStop;
  public static Thread StartReader(IntPtr h) {
    var t = new Thread(() => {
      var b = new byte[65536]; uint r;
      while (!readerStop) {
        if (!ReadFile(h, b, (uint)b.Length, out r, IntPtr.Zero) || r == 0) break;
        for (int i = 0; i < r; i++) if (b[i] == 10) Interlocked.Increment(ref lines);
      }
    });
    t.IsBackground = true; t.Start(); return t;
  }
}
'@

function Sample($p) { $p.Refresh(); "$($p.Threads.Count)/$($p.HandleCount)" }

$col = Start-Process -FilePath $exe -ArgumentList "--pipe=$pipe", "--replay=$replay" -PassThru -WindowStyle Hidden
$held = @()
try {
  Start-Sleep -Milliseconds 800
  "A.idle threads/handles=$(Sample $col)"
  $base = @()
  for ($i = 0; $i -lt 3; $i++) { $h = [IntPtr]::Zero; $base += [Q]::FirstByteMs($pipe, $false, [ref]$h); [Q]::CloseHandle($h) | Out-Null; Start-Sleep -Milliseconds 200 }
  "A.baseline_ident_first_byte_ms=$($base -join ',')"
  Start-Sleep -Milliseconds 1500
  "A.after_baseline threads/handles=$(Sample $col)"

  # B. 자리 안 찬 익명 폭주(정상 클라이언트 없음 — 원천 시작·멈춤이 연결마다)
  [Q]::stop = $false; [Q]::flooded = 0; [Q]::busy = 0
  $jobs = @()
  for ($t = 0; $t -lt $Workers; $t++) { $ps = [PowerShell]::Create(); [void]$ps.AddScript("param(`$n) [Q]::Flood(`$n)").AddArgument($pipe); $jobs += @{ ps = $ps; ar = $ps.BeginInvoke() } }
  $maxT = 0; $maxH = 0
  $end = (Get-Date).AddSeconds(4)
  while ((Get-Date) -lt $end) { $col.Refresh(); if ($col.Threads.Count -gt $maxT) { $maxT = $col.Threads.Count }; if ($col.HandleCount -gt $maxH) { $maxH = $col.HandleCount }; Start-Sleep -Milliseconds 100 }
  [Q]::stop = $true
  foreach ($j in $jobs) { try { $j.ps.EndInvoke($j.ar) } catch {}; $j.ps.Dispose() }
  "B.unfilled_flood_connections=$([Q]::flooded) busy231=$([Q]::busy) max_threads=$maxT max_handles=$maxH"
  Start-Sleep -Seconds 3
  "B.after_3s threads/handles=$(Sample $col)"

  # C. 신원 있는 클라이언트 1개 붙어 읽음
  $h = [IntPtr]::Zero
  $ms = [Q]::FirstByteMs($pipe, $false, [ref]$h)
  $reader = [Q]::StartReader($h); $held += $h
  "C.reader_first_byte_ms=$ms"
  [Q]::lines = 0; Start-Sleep -Seconds 3
  "C.reader_lines_per_3s_before=$([Q]::lines)"
  for ($i = 0; $i -lt 8; $i++) { $x = [IntPtr]::Zero; $m = [Q]::FirstByteMs($pipe, $true, [ref]$x); $held += $x; if ($m -lt 0) { "C.hold_$i=fail" } }
  "C.held_anonymous=8 threads/handles=$(Sample $col)"
  [Q]::stop = $false; [Q]::flooded = 0; [Q]::busy = 0
  $jobs = @()
  for ($t = 0; $t -lt $Workers; $t++) { $ps = [PowerShell]::Create(); [void]$ps.AddScript("param(`$n) [Q]::Flood(`$n)").AddArgument($pipe); $jobs += @{ ps = $ps; ar = $ps.BeginInvoke() } }
  Start-Sleep -Milliseconds 1000
  [Q]::lines = 0
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $res = @(); $maxT = 0; $maxH = 0
  while ($sw.Elapsed.TotalSeconds -lt $FloodSeconds) {
    $x = [IntPtr]::Zero
    $res += [Q]::FirstByteMs($pipe, $false, [ref]$x)
    if ($x -ne [IntPtr]::Zero) { [Q]::CloseHandle($x) | Out-Null }
    $col.Refresh(); if ($col.Threads.Count -gt $maxT) { $maxT = $col.Threads.Count }; if ($col.HandleCount -gt $maxH) { $maxH = $col.HandleCount }
  }
  $secs = [math]::Round($sw.Elapsed.TotalSeconds, 1)
  $lines = [Q]::lines
  [Q]::stop = $true
  foreach ($j in $jobs) { try { $j.ps.EndInvoke($j.ar) } catch {}; $j.ps.Dispose() }
  "C.flood_secs=$secs reader_lines_during=$lines flood_connections=$([Q]::flooded) busy231=$([Q]::busy)"
  "C.flood_ident_first_byte_ms=$($res -join ',')"
  "C.over_2500ms=$(@($res | Where-Object { $_ -gt 2500 -or $_ -lt 0 }).Count) over_5000ms=$(@($res | Where-Object { $_ -gt 5000 -or $_ -lt 0 }).Count) of $($res.Count)"
  "C.max_threads=$maxT max_handles=$maxH"
  Start-Sleep -Seconds 3
  "C.after_3s threads/handles=$(Sample $col)"
} finally {
  [Q]::stop = $true; [Q]::readerStop = $true
  foreach ($x in $held) { if ($x -ne [IntPtr]::Zero) { [Q]::CloseHandle($x) | Out-Null } }
  if ($col -and -not $col.HasExited) { Stop-Process -Id $col.Id -Force }
  Start-Sleep -Milliseconds 300
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  "collector_exited=$((Get-Process -Id $col.Id -ErrorAction SilentlyContinue) -eq $null) tempdir_left=$(Test-Path $dir)"
}
