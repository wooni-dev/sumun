# 진단(설치된 PC, 일반 권한 PowerShell — 관리자 아님): 설치된 수집기 서비스가 앱에 DNS 이름 기록을 보내는가.
# 수집기 파이프에 앱과 같은 방식(SQOS 식별·읽기만)으로 하나 더 붙어 12초 동안 받은 줄을 세고, 그 사이 curl로 네이버를 2번 연다.
# 출력: 받은 줄 종류별 수, curl PID의 연결 줄 수, DNS 줄 수(전체·curl PID), 네이버 DNS 줄 한두 개(이름·답·PID), 상태 줄.
# 바꾸는 것 없음(파이프 읽기만, curl 결과는 버림). 다른 프로그램의 DNS 이름은 출력하지 않는다(네이버만).
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File dns-diag.ps1
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Collections.Generic;
public static class D {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadFile(IntPtr h, byte[] b, uint n, out uint r, IntPtr o);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public static List<string> lines = new List<string>();
  public static int openError;
  public static IntPtr Open(string n) {
    IntPtr h = CreateFileW(n, 0x80000000, 0, IntPtr.Zero, 3, 0x00100000 | 0x00010000, IntPtr.Zero);
    if (h == new IntPtr(-1)) { openError = Marshal.GetLastWin32Error(); return IntPtr.Zero; }
    return h;
  }
  public static void Read(IntPtr h) {
    var t = new Thread(() => {
      var b = new byte[65536]; uint r; var acc = new StringBuilder();
      while (ReadFile(h, b, (uint)b.Length, out r, IntPtr.Zero) && r > 0) {
        acc.Append(Encoding.ASCII.GetString(b, 0, (int)r));
        string s = acc.ToString(); int i;
        while ((i = s.IndexOf('\n')) >= 0) { lock (lines) lines.Add(s.Substring(0, i)); s = s.Substring(i + 1); }
        acc.Clear(); acc.Append(s);
      }
    });
    t.IsBackground = true; t.Start();
  }
}
'@
$h = [D]::Open('\\.\pipe\sumun-collector')
if ($h -eq [IntPtr]::Zero) { "파이프 열기 실패: 오류 $([D]::openError) (2 = 수집기 없음, 231 = 바쁨)"; exit 1 }
[D]::Read($h)
Start-Sleep -Seconds 2
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
$pids = @()
for ($i = 0; $i -lt 2; $i++) {
  $p = Start-Process -FilePath $curl -ArgumentList '-s', '-o', 'NUL', '--noproxy', '*', 'https://www.naver.com' -PassThru -WindowStyle Hidden
  $p.WaitForExit(); $pids += $p.Id
  Start-Sleep -Seconds 2
}
Start-Sleep -Seconds 4
[D]::CloseHandle($h) | Out-Null
$all = @(); [System.Threading.Monitor]::Enter([D]::lines); try { $all = @([D]::lines) } finally { [System.Threading.Monitor]::Exit([D]::lines) }
$ev = @(); foreach ($l in $all) { if ($l.StartsWith('{"data"') -or $l.StartsWith('{"header_pid"') -or $l.Contains('"provider"')) { try { $ev += ($l | ConvertFrom-Json) } catch {} } }
$kn = @($ev | Where-Object { $_.provider -eq 'Microsoft-Windows-Kernel-Network' })
$dns = @($ev | Where-Object { $_.provider -eq 'Microsoft-Windows-DNS-Client' })
$kp = @($ev | Where-Object { $_.provider -eq 'Microsoft-Windows-Kernel-Process' })
"판 줄: $(@($all | Where-Object { $_ -like '{"sumun_collector"*' }).Count)  받은 줄 전체: $($all.Count)"
"curl PID: $($pids -join ',')"
"연결 줄(Kernel-Network): 전체 $($kn.Count), curl PID $(@($kn | Where-Object { $pids -contains [int]$_.data.PID }).Count)"
"프로그램 줄(Kernel-Process): 전체 $($kp.Count)"
"DNS 줄(DNS-Client): 전체 $($dns.Count), curl PID $(@($dns | Where-Object { $pids -contains [int]$_.header_pid }).Count)"
$nv = @($dns | Where-Object { $_.data.QueryName -like '*naver*' } | Select-Object -First 3)
foreach ($d in $nv) { "  네이버 DNS 줄: pid=$($d.header_pid) 이름=$($d.data.QueryName) 답=$($d.data.QueryResults)" }
$ck = @($kn | Where-Object { $pids -contains [int]$_.data.PID } | Select-Object -First 3)
foreach ($k in $ck) { "  curl 연결 줄: id=$($k.id) pid=$($k.data.PID) daddr=$($k.data.daddr) dport=$($k.data.dport)" }
"상태 줄: $(@($all | Where-Object { $_ -like '{"lost"*' -or $_ -like '{"collector_error"*' }) | Select-Object -Last 1)"
