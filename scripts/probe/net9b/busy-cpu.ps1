# [NET-9b] 실제 클라이언트 실측(O31, 계획 E910·E911) — 일반 권한. 디버그 수집기(빈 재생 파일)에 대해:
#  A. 기준선: 아무도 없을 때 수집기 CPU(한 코어 대비 %, 5초)
#  F. 자리 찬 폭주: 신원 모름 8자리를 쥔 뒤 신원 모름 연결(SQOS 없음·익명 번갈아, 열자마자 닫기) 폭주 — 1초 뒤 앱 열기 정책 클라이언트가 붙는가(AF16)·CPU(AF18)
#  U. 자리 안 찬 폭주: 쥔 자리 없이 같은 폭주(연결마다 원천 시작·멈춤 — AF15) — 같은 것
#  Z. 폭주 끝 5초 뒤 CPU
# 앱 열기 정책(src/core/net_client_win.rs open_pipe·spawn 그대로): SQOS 식별·읽기만, 231이면 WaitNamedPipe 300ms × 3번, 실패면 1초 뒤 다시.
# 첫 바이트 ms는 열기에 성공한 뒤부터 잼(앱의 판정 뒤 기준과 같은 쪽 — net9-cases 방법 결함 ②).
# 바꾸는 것: %TEMP%\sumun-net9b-<무작위>\ (끝에 지움). 수집기 프로세스는 끝에 끝낸다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/net9b/busy-cpu.ps1 -Workers 12 -FloodSeconds 10
param([int]$FloodSeconds = 10, [int]$Workers = 12)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$exe = Join-Path $root 'target\debug\sumun-collector.exe'
$rand = -join ((48..57) + (97..102) | Get-Random -Count 8 | ForEach-Object { [char]$_ })
$dir = Join-Path $env:TEMP ('sumun-net9b-' + $rand)
New-Item -ItemType Directory -Force $dir | Out-Null
$replay = Join-Path $dir 'empty.jsonl'
Set-Content -Path $replay -Value '' -Encoding ascii
$pipe = '\\.\pipe\sumun-net9b-' + $rand

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Diagnostics;
public static class B {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadFile(IntPtr h, byte[] b, uint n, out uint r, IntPtr o);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WaitNamedPipeW(string n, uint ms);
  const uint GENERIC_READ = 0x80000000, OPEN_EXISTING = 3, SQOS = 0x00100000, ANON = 0x0, IDENT = 0x00010000;
  static readonly IntPtr BAD = new IntPtr(-1);

  // 폭주: SQOS 없음·익명 번갈아 열자마자 닫기. 231이면 곧바로 다시
  public static volatile bool stop;
  public static int flooded, floodBusy;
  public static void Flood(string n) {
    int k = 0;
    while (!stop) {
      uint f = (k++ % 2 == 0) ? 0u : (SQOS | ANON);
      IntPtr h = CreateFileW(n, GENERIC_READ, 0, IntPtr.Zero, OPEN_EXISTING, f, IntPtr.Zero);
      if (h != BAD) { CloseHandle(h); Interlocked.Increment(ref flooded); }
      else if (Marshal.GetLastWin32Error() == 231) { Interlocked.Increment(ref floodBusy); }
      else Thread.Sleep(1);
    }
  }
  // 신원 모름 자리 하나를 쥠(판 줄을 읽음). 실패면 0
  public static IntPtr Hold(string n) {
    for (int i = 0; i < 400; i++) {
      IntPtr h = CreateFileW(n, GENERIC_READ, 0, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
      if (h != BAD) { var b = new byte[256]; uint r; if (ReadFile(h, b, (uint)b.Length, out r, IntPtr.Zero) && r > 0) return h; CloseHandle(h); return IntPtr.Zero; }
      if (Marshal.GetLastWin32Error() == 231) WaitNamedPipeW(n, 50); else Thread.Sleep(20);
    }
    return IntPtr.Zero;
  }

  // 앱 열기 정책(open_pipe): 231이면 WaitNamedPipe 300ms, 3번까지
  public static int appBusy, appOpens;
  static IntPtr AppOpen(string n) {
    for (int i = 0; i < 3; i++) {
      IntPtr h = CreateFileW(n, GENERIC_READ, 0, IntPtr.Zero, OPEN_EXISTING, SQOS | IDENT, IntPtr.Zero);
      if (h != BAD) return h;
      int e = Marshal.GetLastWin32Error();
      if (e != 231 || i == 2) return IntPtr.Zero;
      Interlocked.Increment(ref appBusy);
      WaitNamedPipeW(n, 300);
    }
    return IntPtr.Zero;
  }
  // 앱 다시 붙기(spawn): 열기 → 판 줄 받으면 연결됨. 아니면 1초 뒤 다시. 마감까지
  public static bool connected; public static long firstByteMs; public static long connectedAtMs; public static IntPtr appHandle;
  public static void AppLoop(string n, int ms) {
    connected = false; firstByteMs = -1; connectedAtMs = -1; appBusy = 0; appOpens = 0; appHandle = IntPtr.Zero;
    var total = Stopwatch.StartNew();
    while (total.ElapsedMilliseconds < ms) {
      appOpens++;
      IntPtr h = AppOpen(n);
      if (h != IntPtr.Zero) {
        var sw = Stopwatch.StartNew();
        var b = new byte[256]; uint r;
        if (ReadFile(h, b, (uint)b.Length, out r, IntPtr.Zero) && r > 0 && System.Text.Encoding.ASCII.GetString(b, 0, (int)r).StartsWith("{\"sumun_collector\":")) {
          firstByteMs = sw.ElapsedMilliseconds; connectedAtMs = total.ElapsedMilliseconds; connected = true; appHandle = h; return;
        }
        CloseHandle(h);
      }
      Thread.Sleep(1000);
    }
  }
}
'@

function Cpu($p) { $p.Refresh(); $p.TotalProcessorTime.TotalMilliseconds }
function Pct($c0, $c1, $ms) { [math]::Round(100.0 * ($c1 - $c0) / $ms, 1) }

function Flood-Phase($tag, [bool]$fill) {
  $held = @()
  if ($fill) { for ($i = 0; $i -lt 8; $i++) { $h = [B]::Hold($pipe); if ($h -eq [IntPtr]::Zero) { "$tag.hold_$i=fail" } else { $held += $h } } }
  [B]::stop = $false; [B]::flooded = 0; [B]::floodBusy = 0
  $jobs = @()
  for ($t = 0; $t -lt $Workers; $t++) { $ps = [PowerShell]::Create(); [void]$ps.AddScript("param(`$n) [B]::Flood(`$n)").AddArgument($pipe); $jobs += @{ ps = $ps; ar = $ps.BeginInvoke() } }
  $c0 = Cpu $col; $sw = [Diagnostics.Stopwatch]::StartNew()
  Start-Sleep -Milliseconds 1000
  [B]::AppLoop($pipe, ($FloodSeconds - 1) * 1000)
  while ($sw.ElapsedMilliseconds -lt $FloodSeconds * 1000) { Start-Sleep -Milliseconds 100 }
  $c1 = Cpu $col; $ms = $sw.ElapsedMilliseconds
  [B]::stop = $true
  foreach ($j in $jobs) { try { $j.ps.EndInvoke($j.ar) } catch {}; $j.ps.Dispose() }
  "$tag.held=$($held.Count) flood_connections=$([B]::flooded) flood_busy231=$([B]::floodBusy) flood_ms=$ms"
  "$tag.app connected=$([B]::connected) connected_at_ms=$([B]::connectedAtMs) first_byte_after_open_ms=$([B]::firstByteMs) app_opens=$([B]::appOpens) app_busy231=$([B]::appBusy)"
  "$tag.cpu_pct_one_core=$(Pct $c0 $c1 $ms)"
  if ([B]::appHandle -ne [IntPtr]::Zero) { [B]::CloseHandle([B]::appHandle) | Out-Null }
  foreach ($h in $held) { [B]::CloseHandle($h) | Out-Null }
}

$col = Start-Process -FilePath $exe -ArgumentList "--pipe=$pipe", "--replay=$replay" -PassThru -WindowStyle Hidden
try {
  Start-Sleep -Milliseconds 1000
  $c0 = Cpu $col; $sw = [Diagnostics.Stopwatch]::StartNew(); Start-Sleep -Seconds 5; $c1 = Cpu $col
  "A.idle_cpu_pct_one_core=$(Pct $c0 $c1 $sw.ElapsedMilliseconds)"
  Flood-Phase 'F' $true
  Start-Sleep -Seconds 3
  Flood-Phase 'U' $false
  Start-Sleep -Seconds 5
  $c0 = Cpu $col; $sw = [Diagnostics.Stopwatch]::StartNew(); Start-Sleep -Seconds 5; $c1 = Cpu $col
  "Z.after_cpu_pct_one_core=$(Pct $c0 $c1 $sw.ElapsedMilliseconds)"
} finally {
  [B]::stop = $true
  if ($col -and -not $col.HasExited) { Stop-Process -Id $col.Id -Force }
  Start-Sleep -Milliseconds 300
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  "collector_exited=$((Get-Process -Id $col.Id -ErrorAction SilentlyContinue) -eq $null) tempdir_left=$(Test-Path $dir)"
}
