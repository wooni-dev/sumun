# [NET-8 검토] 일반 권한 실측: SystemProcessInformation(프로세스를 열지 않는 목록)의 ImageName 칸이 실행 파일 이름 글자를 어떻게 내는지.
# - %TEMP%\sumun-net8-review-<무작위> 아래에 이 PC의 PING.EXE를 여러 이름으로 복사하고, CREATE_SUSPENDED로만 만든다(코드 한 줄도 실행되지 않음) → 목록 조회 → 끝냄 → 폴더 지움.
# - 바깥 연결·관리자·레지스트리·서비스 변경 없음.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net8-review\net8-probe.ps1
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class N8 {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int len, out int need);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct SI { public int cb; public string r; public string d; public string t; public int x, y, xs, ys, xc, yc, fa, fl; public short sw, cr2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hp, ht; public int pid, tid; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("kernel32.dll")] public static extern bool TerminateProcess(IntPtr h, uint c);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CopyFileW(string a, string b, bool f);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool MoveFileW(string a, string b);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool DeleteFileW(string a);

  // 일시 정지로 만든다(CREATE_SUSPENDED|CREATE_NO_WINDOW). 실패면 -Win32 오류
  public static long Start(string app, out IntPtr hp, out IntPtr ht) {
    SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); PI pi;
    hp = IntPtr.Zero; ht = IntPtr.Zero;
    if (!CreateProcessW(app, new StringBuilder("x"), IntPtr.Zero, IntPtr.Zero, false, 0x4 | 0x08000000, IntPtr.Zero, null, ref si, out pi))
      return -Marshal.GetLastWin32Error();
    hp = pi.hp; ht = pi.ht; return pi.pid;
  }

  public class E { public long pid; public int session; public int len, max; public long rel; public long entryOff, nextOff; public string hex; }

  // 목록 한 번. rel = 이름 포인터 - 버퍼 시작(바이트), entryOff = 그 칸의 시작, nextOff = 다음 칸 시작(마지막이면 -1)
  public static List<E> Snap(out int total, out int bufLen) {
    int size = 1 << 20; total = 0; bufLen = 0;
    for (int k = 0; k < 8; k++) {
      IntPtr b = Marshal.AllocHGlobal(size);
      try {
        int need; int st = NtQuerySystemInformation(5, b, size, out need);
        if (st == unchecked((int)0xC0000004)) { size = Math.Max(need, size * 2) + 65536; continue; }
        if (st < 0) throw new Exception("NTSTATUS " + st.ToString("x"));
        bufLen = size;
        var outl = new List<E>(); long off = 0; long baseA = b.ToInt64();
        while (true) {
          int next = Marshal.ReadInt32(b, (int)off);
          E e = new E();
          e.len = (ushort)Marshal.ReadInt16(b, (int)off + 56);
          e.max = (ushort)Marshal.ReadInt16(b, (int)off + 58);
          long p = Marshal.ReadInt64(b, (int)off + 64);
          e.rel = p == 0 ? -1 : p - baseA;
          e.pid = Marshal.ReadInt64(b, (int)off + 80);
          e.session = Marshal.ReadInt32(b, (int)off + 100);
          e.entryOff = off; e.nextOff = next == 0 ? -1 : off + next;
          var sb = new StringBuilder();
          if (p != 0) for (int i = 0; i < e.len / 2; i++) { sb.Append(((ushort)Marshal.ReadInt16(new IntPtr(p + i * 2))).ToString("x4")); sb.Append(' '); }
          e.hex = sb.ToString().TrimEnd();
          outl.Add(e); total++;
          if (next == 0) break;
          off += next;
        }
        return outl;
      } finally { Marshal.FreeHGlobal(b); }
    }
    throw new Exception("size");
  }
}
'@

function Show-Units([string]$s) { ($s.ToCharArray() | ForEach-Object { '{0:x4}' -f [int]$_ }) -join ' ' }

$dir = Join-Path $env:TEMP ('sumun-net8-review-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $dir | Out-Null
$src = Join-Path $env:SystemRoot 'System32\PING.EXE'
$names = [ordered]@{
  'plain'     = 'plain.exe'
  'System'    = 'System'
  'pidfake'   = '(pid 4)'
  'rlo'       = "a$([char]0x202E)gnp.exe"
  'lone'      = "a$([char]0xD800)b.exe"
  'long255'   = ('L' * 251) + '.exe'
  'spaces'    = ' lead and trail .exe'
  'html'      = '<img src=x onerror=alert(1)>.exe'
  'amp'       = "a&amp;b';x.exe"
  'unicode'   = "$([char]0x0441)hrome.exe"
  'zwsp'      = "chr$([char]0x200B)ome.exe"
}
$procs = @()
try {
  "0.src = $src"
  foreach ($k in $names.Keys) {
    $p = '\\?\' + (Join-Path $dir $names[$k])
    $ok = [N8]::CopyFileW($src, $p, $true)
    if (-not $ok) { "1.copy[$k] fail err=$([Runtime.InteropServices.Marshal]::GetLastWin32Error())"; continue }
    $hp = [IntPtr]::Zero; $ht = [IntPtr]::Zero
    $pid_ = [N8]::Start($p, [ref]$hp, [ref]$ht)
    "1.start[$k] pid_or_err=$pid_ want_units_len=$($names[$k].Length)"
    if ($pid_ -gt 0) { $procs += [pscustomobject]@{ key = $k; pid = $pid_; hp = $hp; ht = $ht; path = $p } }
  }
  # ADS(대체 데이터 스트림)에서 시작 시도
  $host_ = Join-Path $dir 'host.txt'
  Set-Content -LiteralPath $host_ -Value 'x' -Encoding ascii
  $ads = $host_ + ':evil.exe'
  $okAds = [N8]::CopyFileW($src, $ads, $false)
  "1.copy[ads] ok=$okAds err=$([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  if ($okAds) {
    $hp = [IntPtr]::Zero; $ht = [IntPtr]::Zero
    $pid_ = [N8]::Start($ads, [ref]$hp, [ref]$ht)
    "1.start[ads] pid_or_err=$pid_"
    if ($pid_ -gt 0) { $procs += [pscustomobject]@{ key = 'ads'; pid = $pid_; hp = $hp; ht = $ht; path = $ads } }
  }

  $total = 0; $bl = 0
  $snap = [N8]::Snap([ref]$total, [ref]$bl)
  "2.snap total=$total buf=$bl"
  foreach ($p in $procs) {
    $e = $snap | Where-Object { $_.pid -eq $p.pid } | Select-Object -First 1
    if (-not $e) { "2.name[$($p.key)] pid=$($p.pid) NOT_IN_LIST"; continue }
    $inEntry = ($e.rel -ge $e.entryOff) -and (($e.nextOff -lt 0) -or ($e.rel + $e.len -le $e.nextOff))
    "2.name[$($p.key)] len=$($e.len) max=$($e.max) rel-entry=$($e.rel - $e.entryOff) in_own_entry=$inEntry units=$($e.hex)"
  }
  # 실행 중 이름 바꾸기 뒤 목록 이름이 바뀌는가
  $pl = $procs | Where-Object { $_.key -eq 'plain' } | Select-Object -First 1
  if ($pl) {
    $mv = [N8]::MoveFileW($pl.path, (Join-Path $dir 'renamed.exe'))
    $snap2 = [N8]::Snap([ref]$total, [ref]$bl)
    $e2 = $snap2 | Where-Object { $_.pid -eq $pl.pid } | Select-Object -First 1
    "3.rename ok=$mv after_units=$($e2.hex)"
  }
  # 이 PC 목록 통계(이름 길이·빈 이름·포인터 위치·세션)
  $lens = $snap | ForEach-Object { $_.len / 2 }
  $empty = @($snap | Where-Object { $_.len -eq 0 })
  $outside = @($snap | Where-Object { $_.len -gt 0 -and -not (($_.rel -ge $_.entryOff) -and (($_.nextOff -lt 0) -or ($_.rel + $_.len -le $_.nextOff))) })
  $odd = @($snap | Where-Object { $_.len % 2 -ne 0 -or $_.len -gt $_.max })
  $sess = ($snap | Group-Object session | ForEach-Object { "$($_.Name):$($_.Count)" }) -join ','
  "4.stats count=$($snap.Count) max_chars=$(($lens | Measure-Object -Maximum).Maximum) empty=$($empty.Count) (pids=$(($empty | ForEach-Object { $_.pid }) -join ',')) name_outside_own_entry=$($outside.Count) odd_or_len_gt_max=$($odd.Count) sessions=$sess"
  $pseudo = $snap | Where-Object { $_.pid -le 300 } | ForEach-Object {
    $u = $_.hex -split ' ' | Where-Object { $_ } | ForEach-Object { [char][Convert]::ToInt32($_, 16) }
    "$($_.pid)=" + (-join $u)
  }
  "4.low_pids $($pseudo -join ' | ')"
  $dup = $snap | Where-Object { $_.len -gt 0 } | Group-Object hex | Where-Object { $_.Count -gt 1 } | Measure-Object
  "4.same_name_groups=$($dup.Count)"
} finally {
  foreach ($p in $procs) {
    [void][N8]::TerminateProcess($p.hp, 1)
    [void][N8]::CloseHandle($p.ht); [void][N8]::CloseHandle($p.hp)
  }
  Start-Sleep -Milliseconds 300
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
  "9.left=$(Test-Path -LiteralPath $dir)"
}
