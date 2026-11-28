# [NET-3] 진단: 쉬지 않고 열고 닫는 클라이언트가 실제 수집기 파이프에서 231(ERROR_PIPE_BUSY)을 받는가
# - net3_pipe.rs p3·p8·p10은 열기가 늘 바로 된다고 가정한다. 이 스크립트는 그 가정이 서버 구현과 상관없이 깨질 수 있음을 본다.
# - A: CreateFile만(다시 시도 없음) 200회 / B: 231이면 WaitNamedPipe(2초) 뒤 다시 여는 클라이언트(MS 문서의 권장 꼴) 200회
# - 일반 권한. 디버그 수집기(target\debug\sumun-collector.exe — 먼저 cargo build)를 임시 재생 파일로 띄우고 끝에 끝낸다. 바꾸는 것 없음
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3-busy.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$exe = Join-Path $root 'target\debug\sumun-collector.exe'
if (-not (Test-Path $exe)) { Write-Output "no_collector=$exe"; exit 1 }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class P {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool WaitNamedPipeW(string n, uint ms);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public static int Open(string n) {
    IntPtr h = CreateFileW(n, 0x80000000, 0, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (h == new IntPtr(-1)) return Marshal.GetLastWin32Error();
    CloseHandle(h); return 0;
  }
  public static int OpenRetry(string n) {
    for (int i = 0; i < 5; i++) {
      int e = Open(n);
      if (e != 231) return e;
      if (!WaitNamedPipeW(n, 2000)) return Marshal.GetLastWin32Error();
    }
    return 231;
  }
}
'@

$dir = Join-Path $env:TEMP ('sumun-net3-busy-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $dir | Out-Null
$file = Join-Path $dir 'events.jsonl'
Set-Content -Path $file -Value '' -NoNewline
$pipe = '\\.\pipe\sumun-net3-busy-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$p = Start-Process -FilePath $exe -ArgumentList "--replay=$file", "--pipe=$pipe" -PassThru -WindowStyle Hidden
try {
  $t = [Diagnostics.Stopwatch]::StartNew()
  while ($t.ElapsedMilliseconds -lt 5000 -and [P]::Open($pipe) -ne 0) { Start-Sleep -Milliseconds 50 }
  Start-Sleep -Milliseconds 500
  foreach ($round in 1..3) {
    $a = @{}; foreach ($i in 1..200) { $e = [P]::Open($pipe); $a[$e] = 1 + [int]$a[$e] }
    $b = @{}; foreach ($i in 1..200) { $e = [P]::OpenRetry($pipe); $b[$e] = 1 + [int]$b[$e] }
    $fa = ($a.Keys | Sort-Object | ForEach-Object { "$_=$($a[$_])" }) -join ','
    $fb = ($b.Keys | Sort-Object | ForEach-Object { "$_=$($b[$_])" }) -join ','
    Write-Output "round$round A_no_retry(err=count)=$fa  B_wait_retry(err=count)=$fb"
  }
} finally {
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  Remove-Item -Recurse -Force $dir
  Write-Output "cleanup collector_alive=$([bool](Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) dir_left=$(Test-Path $dir)"
}
