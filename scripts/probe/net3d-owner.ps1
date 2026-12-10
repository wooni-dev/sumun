# NET-3d 실측 E806~E812(일반 권한), E813(관리자 — 사용자가 실행: 같은 측정을 LOCAL SERVICE 예약 작업으로).
# 계정 출처(D-B1) "세션 번호 길"에 쓸 OS 정보가 프로세스를 열지 않고도 얻어지는지 본다.
# E806 [탐색]: NtQuerySystemInformation(SystemProcessInformation) — 프로세스 수·세션별 수·생성 시각 0인 수
# E807: WTSEnumerateProcessesExW(level 1)의 pUserSid는 토큰을 열 수 있는 프로세스에만 있다(sid_without_token=0)
# E808: WTSEnumerateSessionsW + WTSQuerySessionInformationW(사용자·도메인) → LookupAccountNameW 결과가 이 프로세스 세션에서 내 SID(OWN)
# E809 [탐색]: EnumServicesStatusExW 실행 중 서비스 PID·QueryServiceConfigW 시작 계정 종류
# E810: Microsoft-Windows-Kernel-Process 이벤트 1(ProcessStart) 판마다 SessionID 칸이 있는지
# E811: 열 수 있는 프로세스에서 ProcessIdToSessionId == NtQuerySystemInformation의 SessionId(불일치 0)
# E812 [탐색]: 세션 0 프로세스 중 서비스 PID가 아닌 수(세션 0 길에서 "모름"이 될 몫)
# PC를 바꾸지 않는다(일반 모드). -LocalService(관리자)는 예약 작업 sumun-net3d와 임시 폴더 C:\Windows\Temp\sumun-net3d-<난수>를 잠깐 만들고 지운다(N38).
# 결과에 사용자 이름·SID·주소를 내지 않는다(N40 — SID는 OWN·SYSTEM·SERVICE·OTHER 종류로만).
# 실행(일반): powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3d-owner.ps1
# 실행(관리자, E813): powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3d-owner.ps1 -LocalService
#   결과: %TEMP%\sumun-net3d-result.txt(Claude가 읽고 지움)
param([switch]$LocalService, [string]$MeasureOut, [string]$OwnSid)

$measure = {
  param([string]$Out, [string]$Own)
  function W($s) { Add-Content -Encoding utf8 $Out $s }
  Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class N3d {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ProcessIdToSessionId(uint pid, out uint s);
  [DllImport("wtsapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WTSEnumerateProcessesExW(IntPtr h, ref int level, int session, out IntPtr info, out int count);
  [DllImport("wtsapi32.dll", SetLastError=true)] static extern bool WTSFreeMemoryExW(int cls, IntPtr p, int n);
  [DllImport("wtsapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WTSEnumerateSessionsW(IntPtr h, int r, int v, out IntPtr info, out int count);
  [DllImport("wtsapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WTSQuerySessionInformationW(IntPtr h, int session, int cls, out IntPtr buf, out int bytes);
  [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr p);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool LookupAccountNameW(string sys, string name, byte[] sid, ref int cb, StringBuilder dom, ref int cd, out int use);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr OpenSCManagerW(string m, string d, uint a);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool EnumServicesStatusExW(IntPtr h, int lvl, uint type, uint state, IntPtr buf, int cb, out int need, out int n, ref int resume, string group);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr OpenServiceW(IntPtr h, string name, uint a);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool QueryServiceConfigW(IntPtr h, IntPtr buf, int cb, out int need);
  [DllImport("advapi32.dll")] static extern bool CloseServiceHandle(IntPtr h);

  public class P { public uint Pid; public uint Session; public long Create; }
  public static int LastErr;
  public static List<P> Procs() {
    var list = new List<P>();
    int size = 1 << 20; IntPtr b = IntPtr.Zero; int st = 0, r;
    for (int i = 0; i < 6; i++) {
      b = Marshal.AllocHGlobal(size);
      st = NtQuerySystemInformation(5, b, size, out r);
      if (st == 0) break;
      Marshal.FreeHGlobal(b); b = IntPtr.Zero; size = Math.Max(size * 2, r + 65536);
    }
    LastErr = st;
    if (b == IntPtr.Zero) return list;
    long off = 0;
    while (true) {
      IntPtr e = new IntPtr(b.ToInt64() + off);
      var p = new P();
      p.Create = Marshal.ReadInt64(e, 32);
      p.Pid = (uint)Marshal.ReadIntPtr(e, 80).ToInt64();
      p.Session = (uint)Marshal.ReadInt32(e, 100);
      list.Add(p);
      int next = Marshal.ReadInt32(e, 0);
      if (next == 0) break;
      off += next;
    }
    Marshal.FreeHGlobal(b);
    return list;
  }
  public static bool TokenOpens(uint pid) {
    IntPtr h = OpenProcess(0x1000, false, pid); if (h == IntPtr.Zero) return false;
    IntPtr t; bool ok = OpenProcessToken(h, 8, out t); if (ok) CloseHandle(t); CloseHandle(h); return ok;
  }
  public static int SessionOf(uint pid) { uint s; return ProcessIdToSessionId(pid, out s) ? (int)s : -1; }
  // WTS: pid -> sid 글자(없으면 없음)
  public static Dictionary<uint, string> WtsSids(out int total) {
    var d = new Dictionary<uint, string>(); total = -1;
    int level = 1; IntPtr info; int n;
    if (!WTSEnumerateProcessesExW(IntPtr.Zero, ref level, -2, out info, out n)) { LastErr = Marshal.GetLastWin32Error(); return d; }
    total = n; int sz = IntPtr.Size == 8 ? 64 : 48;
    for (int i = 0; i < n; i++) {
      IntPtr e = new IntPtr(info.ToInt64() + (long)i * sz);
      uint pid = (uint)Marshal.ReadInt32(e, 4);
      IntPtr sid = Marshal.ReadIntPtr(e, 16);
      if (sid != IntPtr.Zero) d[pid] = new System.Security.Principal.SecurityIdentifier(sid).Value;
    }
    WTSFreeMemoryExW(1, info, n);
    return d;
  }
  public class S { public int Id; public int State; public string Result; }
  public static List<S> Sessions() {
    var l = new List<S>(); IntPtr info; int n;
    if (!WTSEnumerateSessionsW(IntPtr.Zero, 0, 1, out info, out n)) { LastErr = Marshal.GetLastWin32Error(); return l; }
    int sz = IntPtr.Size == 8 ? 24 : 12;
    for (int i = 0; i < n; i++) {
      IntPtr e = new IntPtr(info.ToInt64() + (long)i * sz);
      var s = new S(); s.Id = Marshal.ReadInt32(e, 0); s.State = Marshal.ReadInt32(e, IntPtr.Size == 8 ? 16 : 8);
      IntPtr ub, db; int cb;
      if (!WTSQuerySessionInformationW(IntPtr.Zero, s.Id, 5, out ub, out cb)) { s.Result = "!query_user:" + Marshal.GetLastWin32Error(); l.Add(s); continue; }
      string user = Marshal.PtrToStringUni(ub); WTSFreeMemory(ub);
      if (!WTSQuerySessionInformationW(IntPtr.Zero, s.Id, 7, out db, out cb)) { s.Result = "!query_domain:" + Marshal.GetLastWin32Error(); l.Add(s); continue; }
      string dom = Marshal.PtrToStringUni(db); WTSFreeMemory(db);
      if (string.IsNullOrEmpty(user)) { s.Result = "!no_user"; l.Add(s); continue; }
      byte[] sid = new byte[256]; int cbs = 256; var sb = new StringBuilder(256); int cd = 256; int use;
      if (!LookupAccountNameW(null, dom + "\\" + user, sid, ref cbs, sb, ref cd, out use)) { s.Result = "!lookup:" + Marshal.GetLastWin32Error(); l.Add(s); continue; }
      s.Result = new System.Security.Principal.SecurityIdentifier(sid, 0).Value + "|use=" + use;
      l.Add(s);
    }
    WTSFreeMemory(info);
    return l;
  }
  // 실행 중 Win32 서비스: pid -> 시작 계정(못 읽으면 "!config:오류")
  public static Dictionary<uint, List<string>> Services(out int count) {
    var d = new Dictionary<uint, List<string>>(); count = -1;
    IntPtr scm = OpenSCManagerW(null, null, 0x0004 | 0x0001);
    if (scm == IntPtr.Zero) { LastErr = Marshal.GetLastWin32Error(); return d; }
    // 1차 판(078260b)은 버퍼 1MiB를 줘 1783(RPC_X_BAD_STUB_DATA) — 문서상 상한 256KiB, 넘치면 resume으로 이어 받음(234)
    int need, n, resume = 0; const int CB = 256 * 1024; IntPtr buf = Marshal.AllocHGlobal(CB);
    int sz = IntPtr.Size == 8 ? 56 : 44; int pidOff = IntPtr.Size == 8 ? 16 + 28 : 8 + 28;
    IntPtr cfg = Marshal.AllocHGlobal(8192);
    count = 0;
    while (true) {
    bool more = false;
    if (!EnumServicesStatusExW(scm, 0, 0x30, 1, buf, CB, out need, out n, ref resume, null)) {
      int err = Marshal.GetLastWin32Error();
      if (err != 234) { LastErr = err; count = -1; break; }
      more = true;
    }
    count += n;
    for (int i = 0; i < n; i++) {
      IntPtr e = new IntPtr(buf.ToInt64() + (long)i * sz);
      string name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(e, 0));
      uint pid = (uint)Marshal.ReadInt32(e, pidOff);
      if (pid == 0) continue;
      string acct;
      IntPtr sv = OpenServiceW(scm, name, 0x0001);
      if (sv == IntPtr.Zero) acct = "!open:" + Marshal.GetLastWin32Error();
      else {
        int nd;
        if (QueryServiceConfigW(sv, cfg, 8192, out nd)) acct = Marshal.PtrToStringUni(Marshal.ReadIntPtr(cfg, IntPtr.Size == 8 ? 48 : 28)) ?? "";
        else acct = "!config:" + Marshal.GetLastWin32Error();
        CloseServiceHandle(sv);
      }
      if (!d.ContainsKey(pid)) d[pid] = new List<string>();
      d[pid].Add(acct);
    }
    if (!more) break;
    }
    Marshal.FreeHGlobal(cfg); Marshal.FreeHGlobal(buf); CloseServiceHandle(scm);
    return d;
  }
}
"@
  function Kind([string]$sid) {
    if ($sid -eq $Own) { 'OWN' }
    elseif ($sid -match '^S-1-5-(18|19|20)$') { 'SYSTEM' }
    elseif ($sid -match '^S-1-5-(80|82|90|96)-') { 'SERVICE' }
    else { 'OTHER' }
  }
  function AcctKind([string]$a) {
    if ($a -like '!*') { ($a -split ':')[0] }
    elseif ($a -match '^(LocalSystem|NT AUTHORITY\\(LocalService|NetworkService|LOCAL SERVICE|NETWORK SERVICE|SYSTEM))$') { 'system' }
    elseif ($a -like 'NT SERVICE\*') { 'virtual' }
    elseif ($a -eq '') { 'empty' }
    else { 'other' }
  }
  W ("account_kind=" + (Kind ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)))
  $procs = [N3d]::Procs()
  $real = @($procs | Where-Object { $_.Pid -ne 0 -and $_.Pid -ne 4 })
  $hist = ($procs | Group-Object Session | Sort-Object { [int]$_.Name } | ForEach-Object { "s$($_.Name):$($_.Count)" }) -join ','
  W ("E806 ntqsi_status=$([N3d]::LastErr) processes=$($procs.Count) get_process=$(@(Get-Process).Count) sessions=$hist create_time_zero=$(@($real | Where-Object { $_.Create -eq 0 }).Count)")
  $wtsTotal = 0
  $wts = [N3d]::WtsSids([ref]$wtsTotal)
  $tokenOk = 0; $sidNoTok = 0; $sidKinds = @{}
  foreach ($p in $real) {
    $t = [N3d]::TokenOpens($p.Pid)
    if ($t) { $tokenOk++ }
    if ($wts.ContainsKey($p.Pid)) {
      $k = Kind $wts[$p.Pid]; $sidKinds[$k] = 1 + [int]$sidKinds[$k]
      if (-not $t) { $sidNoTok++ }
    }
  }
  W ("E807 wts_total=$wtsTotal with_sid=$($wts.Count) token_opens=$tokenOk sid_without_token=$sidNoTok sid_kinds=" + (($sidKinds.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name):$($_.Value)" }) -join ','))
  $mySession = [N3d]::SessionOf([uint32]$PID)
  foreach ($s in [N3d]::Sessions()) {
    $r = $s.Result
    $res = if ($r -like '!*') { $r } else { $parts = $r -split '\|'; (Kind $parts[0]) + "," + $parts[1] }
    W ("E808 session=$($s.Id) mine=$($s.Id -eq $mySession) state=$($s.State) owner=$res")
  }
  $svcCount = 0
  $svc = [N3d]::Services([ref]$svcCount)
  $ak = @{}
  foreach ($kv in $svc.GetEnumerator()) { foreach ($a in $kv.Value) { $k = AcctKind $a; $ak[$k] = 1 + [int]$ak[$k] } }
  $mixed = @($svc.GetEnumerator() | Where-Object { @($_.Value | ForEach-Object { AcctKind $_ } | Sort-Object -Unique).Count -gt 1 }).Count
  W ("E809 scm_err=$(if ($svcCount -lt 0) { [N3d]::LastErr } else { 0 }) running_services=$svcCount service_pids=$($svc.Count) account_kinds=" + (($ak.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name):$($_.Value)" }) -join ',') + " pids_with_mixed_kinds=$mixed")
  try {
    $evs = @((Get-WinEvent -ListProvider 'Microsoft-Windows-Kernel-Process' -ErrorAction Stop).Events | Where-Object { $_.Id -eq 1 })
    foreach ($e in $evs) { W ("E810 event1_version=$($e.Version) has_SessionID=" + [bool]($e.Template -match 'name="SessionID"')) }
  } catch { W ("E810 error=" + ($_.Exception.GetType().Name)) }
  $cmp = 0; $mis = 0
  foreach ($p in $real) { $s = [N3d]::SessionOf($p.Pid); if ($s -ge 0) { $cmp++; if ($s -ne [int]$p.Session) { $mis++ } } }
  W ("E811 compared=$cmp mismatch=$mis")
  $s0 = @($real | Where-Object { $_.Session -eq 0 })
  $s0svc = @($s0 | Where-Object { $svc.ContainsKey($_.Pid) }).Count
  W ("E812 session0=$($s0.Count) session0_service_pid=$s0svc session0_not_service=$($s0.Count - $s0svc)")
  W "done"
}

if ($MeasureOut) {
  # LOCAL SERVICE 예약 작업이 부르는 길
  & $measure $MeasureOut $OwnSid
  exit 0
}

$own = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
if (-not $LocalService) {
  $tmp = Join-Path $env:TEMP ("sumun-net3d-" + [guid]::NewGuid().ToString('N').Substring(0, 8) + ".txt")
  try { & $measure $tmp $own; Get-Content $tmp -Encoding utf8 | ForEach-Object { "normal $_" } } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
  "left_tmp=$(Test-Path $tmp)"
  exit 0
}

# E813(관리자): 같은 측정을 LOCAL SERVICE로
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Output "관리자 PowerShell에서 실행해야 합니다."; exit 2 }
$out = Join-Path $env:TEMP 'sumun-net3d-result.txt'
$lines = New-Object System.Collections.Generic.List[string]
$task = 'sumun-net3d'
$dir = Join-Path 'C:\Windows\Temp' ("sumun-net3d-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $dir | Out-Null
icacls $dir /grant '*S-1-5-19:(OI)(CI)M' | Out-Null
Copy-Item $PSCommandPath (Join-Path $dir 'm.ps1')
$res = Join-Path $dir 'out.txt'
try {
  $runCmd = "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$dir\m.ps1`" -MeasureOut `"$res`" -OwnSid $own > `"$dir\ps-out.txt`" 2>&1`r`n"
  Set-Content -Encoding ascii (Join-Path $dir 'run.cmd') $runCmd
  $act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$dir\run.cmd`""
  $pr = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCALSERVICE' -LogonType ServiceAccount
  # NET-1c 3회차: 노트북 배터리면 기본 설정은 작업을 대기열에만 둔다
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  Register-ScheduledTask -TaskName $task -Action $act -Principal $pr -Settings $set -Force | Out-Null
  Start-ScheduledTask -TaskName $task
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    if ((Test-Path $res) -and ((Get-Content $res -ErrorAction SilentlyContinue) -match '^done')) { break }
    Start-Sleep -Milliseconds 500
  }
  $st = (Get-ScheduledTask -TaskName $task).State
  $lines.Add("E813 task_state=$st result_file=$(Test-Path $res)")
  if (Test-Path $res) { Get-Content $res -Encoding utf8 | ForEach-Object { $lines.Add("E813 localservice $_") } }
  else {
    $psOut = Join-Path $dir 'ps-out.txt'
    if (Test-Path $psOut) { Get-Content $psOut | Select-Object -First 6 | ForEach-Object { $t = $_ -replace [regex]::Escape($env:USERNAME), '<user>'; $lines.Add("E813 ps_out: " + $t.Substring(0, [Math]::Min(200, $t.Length))) } }
  }
} finally {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
}
$lines.Add("E813 task_left=$([bool](Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) dir_left=$(Test-Path $dir)")
$lines | Set-Content -Encoding utf8 $out
$lines
