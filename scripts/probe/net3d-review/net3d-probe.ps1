# [NET-3d 검토] 연결 주인 계정 판정(세션 번호 → 세션 사용자, 세션 0 → SCM 서비스 목록)의 재료를 일반 권한으로 본다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3d-review\net3d-probe.ps1
# 하지 않는 것: 관리자 실행, 계정·예약 작업·서비스 만들기, 레지스트리·설정 바꾸기, 바깥 연결.
# 만드는 것: 짧은 cmd.exe 자식(6번, 끝까지 기다림). 파일은 만들지 않는다.
# 출력 가림: 내 SID → OWN, 다른 사람 계정 SID → USER_n, 내 이름 → OWN_NAME, 다른 이름 → NAME_n, 이 PC 이름 → PC, 다른 도메인 → DOM_n.
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class N3d {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int ret);
  [DllImport("wtsapi32.dll", SetLastError=true)] static extern bool WTSEnumerateProcessesExW(IntPtr h, ref int level, int session, out IntPtr info, out int count);
  [DllImport("wtsapi32.dll", SetLastError=true)] static extern bool WTSFreeMemoryExW(int cls, IntPtr mem, int count);
  [DllImport("wtsapi32.dll", SetLastError=true)] static extern bool WTSEnumerateSessionsW(IntPtr h, int res, int ver, out IntPtr info, out int count);
  [DllImport("wtsapi32.dll", SetLastError=true)] static extern bool WTSQuerySessionInformationW(IntPtr h, int session, int cls, out IntPtr buf, out int bytes);
  [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr p);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr str);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool LookupAccountNameW(string sys, string name, byte[] sid, ref int sidLen, StringBuilder dom, ref int domLen, out int use);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool ConvertSidToStringSidW(byte[] sid, out IntPtr str);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr OpenSCManagerW(string m, string d, int a);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr OpenServiceW(IntPtr scm, string name, int a);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool CloseServiceHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool EnumServicesStatusExW(IntPtr scm, int level, int type, int state, IntPtr buf, int size, out int need, out int count, ref int resume, string group);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool QueryServiceConfigW(IntPtr svc, IntPtr buf, int size, out int need);

  public class Proc { public uint Pid; public uint Parent; public uint Session; public long Create; public string Name; }
  public static List<Proc> Snapshot(out int tries) {
    int len = 1 << 20; tries = 0;
    while (true) {
      tries++;
      IntPtr buf = Marshal.AllocHGlobal(len);
      try {
        int ret; int st = NtQuerySystemInformation(5, buf, len, out ret);
        if (st == unchecked((int)0xC0000004)) { len = Math.Max(len * 2, ret + 65536); continue; }
        if (st != 0) throw new Exception("NtQuerySystemInformation 0x" + st.ToString("X"));
        var list = new List<Proc>(); int off = 0;
        while (true) {
          IntPtr e = buf + off;
          int next = Marshal.ReadInt32(e, 0);
          var p = new Proc();
          p.Create = Marshal.ReadInt64(e, 32);
          int nlen = Marshal.ReadInt16(e, 56) & 0xFFFF; IntPtr nb = Marshal.ReadIntPtr(e, 64);
          p.Name = nb == IntPtr.Zero ? "" : Marshal.PtrToStringUni(nb, nlen / 2);
          p.Pid = (uint)Marshal.ReadIntPtr(e, 80).ToInt64();
          p.Parent = (uint)Marshal.ReadIntPtr(e, 88).ToInt64();
          p.Session = (uint)Marshal.ReadInt32(e, 100);
          list.Add(p);
          if (next == 0) break; off += next;
        }
        return list;
      } finally { Marshal.FreeHGlobal(buf); }
    }
  }

  static string SidStr(IntPtr sid) {
    IntPtr s; if (!ConvertSidToStringSidW(sid, out s)) return "ERR";
    string r = Marshal.PtrToStringUni(s); LocalFree(s); return r;
  }
  // PID → SID 글자(없으면 "NULL")
  public static Dictionary<uint, string> WtsSids(out int err) {
    var d = new Dictionary<uint, string>(); int level = 1; IntPtr info; int count; err = 0;
    if (!WTSEnumerateProcessesExW(IntPtr.Zero, ref level, -2, out info, out count)) { err = Marshal.GetLastWin32Error(); return d; }
    int size = 8 + IntPtr.Size * 2 + 4 * 6 + 16;
    for (int i = 0; i < count; i++) {
      IntPtr e = info + i * size;
      uint pid = (uint)Marshal.ReadInt32(e, 4);
      IntPtr sid = Marshal.ReadIntPtr(e, 8 + IntPtr.Size);
      d[pid] = sid == IntPtr.Zero ? "NULL" : SidStr(sid);
    }
    WTSFreeMemoryExW(1, info, count);
    return d;
  }

  public class Sess { public int Id; public int State; public string Station; public string User; public string Domain; public int UserErr; public int DomErr; }
  static string Q(int id, int cls, out int err) {
    IntPtr b; int n; err = 0;
    if (!WTSQuerySessionInformationW(IntPtr.Zero, id, cls, out b, out n)) { err = Marshal.GetLastWin32Error(); return null; }
    string s = Marshal.PtrToStringUni(b); WTSFreeMemory(b); return s;
  }
  public static List<Sess> Sessions(out int err) {
    var l = new List<Sess>(); IntPtr info; int count; err = 0;
    if (!WTSEnumerateSessionsW(IntPtr.Zero, 0, 1, out info, out count)) { err = Marshal.GetLastWin32Error(); return l; }
    int size = 4 + IntPtr.Size + 4 + 4; size = (size + IntPtr.Size - 1) / IntPtr.Size * IntPtr.Size;
    for (int i = 0; i < count; i++) {
      IntPtr e = info + i * size;
      var s = new Sess(); s.Id = Marshal.ReadInt32(e, 0);
      s.Station = Marshal.PtrToStringUni(Marshal.ReadIntPtr(e, IntPtr.Size));
      s.State = Marshal.ReadInt32(e, IntPtr.Size * 2);
      int ue, de; s.User = Q(s.Id, 5, out ue); s.Domain = Q(s.Id, 7, out de); s.UserErr = ue; s.DomErr = de;
      l.Add(s);
    }
    WTSFreeMemory(info);
    return l;
  }

  // 이름 → (SID 글자, 종류 SID_NAME_USE, 찾은 도메인) — 실패면 오류 번호
  public static string Lookup(string name, out int use, out string dom, out int err) {
    byte[] sid = new byte[256]; int sl = 256; var d = new StringBuilder(256); int dl = 256; err = 0; dom = null;
    if (!LookupAccountNameW(null, name, sid, ref sl, d, ref dl, out use)) { err = Marshal.GetLastWin32Error(); return null; }
    dom = d.ToString(); IntPtr s; ConvertSidToStringSidW(sid, out s); string r = Marshal.PtrToStringUni(s); LocalFree(s); return r;
  }

  public class Svc { public string Name; public int Type; public int State; public uint Pid; public string StartName; public int CfgErr; }
  public static List<Svc> Services(int type, out int err) {
    var l = new List<Svc>(); err = 0;
    IntPtr scm = OpenSCManagerW(null, null, 0x0004 | 0x0001); // ENUMERATE_SERVICE | CONNECT
    if (scm == IntPtr.Zero) { err = Marshal.GetLastWin32Error(); return l; }
    int need, count, resume = 0;
    EnumServicesStatusExW(scm, 0, type, 3, IntPtr.Zero, 0, out need, out count, ref resume, null);
    IntPtr buf = Marshal.AllocHGlobal(need + 4096); resume = 0;
    if (!EnumServicesStatusExW(scm, 0, type, 3, buf, need + 4096, out need, out count, ref resume, null)) { err = Marshal.GetLastWin32Error(); }
    int size = IntPtr.Size * 2 + 36; size = (size + 7) / 8 * 8;
    IntPtr cfg = Marshal.AllocHGlobal(8192);
    for (int i = 0; i < count; i++) {
      IntPtr e = buf + i * size; var s = new Svc();
      s.Name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(e, 0));
      IntPtr st = e + IntPtr.Size * 2;
      s.Type = Marshal.ReadInt32(st, 0); s.State = Marshal.ReadInt32(st, 4); s.Pid = (uint)Marshal.ReadInt32(st, 28);
      IntPtr h = OpenServiceW(scm, s.Name, 0x0001); // SERVICE_QUERY_CONFIG
      if (h == IntPtr.Zero) { s.CfgErr = Marshal.GetLastWin32Error(); }
      else {
        int n; if (!QueryServiceConfigW(h, cfg, 8192, out n)) { s.CfgErr = Marshal.GetLastWin32Error(); }
        else { IntPtr p = Marshal.ReadIntPtr(cfg, 12 + 4 + IntPtr.Size * 4); s.StartName = p == IntPtr.Zero ? "" : Marshal.PtrToStringUni(p); }
        CloseServiceHandle(h);
      }
      l.Add(s);
    }
    Marshal.FreeHGlobal(cfg); Marshal.FreeHGlobal(buf); CloseServiceHandle(scm);
    return l;
  }
}
'@

$me = [Security.Principal.WindowsIdentity]::GetCurrent()
$ownSid = $me.User.Value
$ownName = $env:USERNAME
$pc = $env:COMPUTERNAME
$userMap = @{}; $nameMap = @{}; $domMap = @{}
function Hide-Sid([string]$s) {
  if (-not $s) { return '-' }
  if ($s -eq $ownSid) { return 'OWN' }
  if ($s -like 'S-1-5-21-*') { if (-not $userMap.ContainsKey($s)) { $userMap[$s] = 'USER_' + ($userMap.Count + 1) }; return $userMap[$s] }
  return $s
}
function Hide-Name([string]$n) {
  if (-not $n) { return '(빈)' }
  if ($n -ieq $ownName) { return 'OWN_NAME' }
  if (-not $nameMap.ContainsKey($n)) { $nameMap[$n] = 'NAME_' + ($nameMap.Count + 1) }; return $nameMap[$n]
}
function Hide-Dom([string]$d) {
  if (-not $d) { return '(빈)' }
  if ($d -ieq $pc) { return 'PC' }
  if ($d -in @('NT AUTHORITY', 'NT SERVICE', 'BUILTIN', 'Window Manager', 'Font Driver Host')) { return $d }
  if (-not $domMap.ContainsKey($d)) { $domMap[$d] = 'DOM_' + ($domMap.Count + 1) }; return $domMap[$d]
}
function Hide-Start([string]$s) {
  if ($null -eq $s) { return '(못읽음)' }
  if ($s -eq '') { return '(빈)' }
  if ($s -match '^(?i)(LocalSystem|NT AUTHORITY\\.*|NT SERVICE\\.*)$') { return $s }
  return 'OTHER(' + (Hide-Name ($s -replace '^.*\\', '')) + ')'
}

# ---- 1. 프로세스 목록(프로세스를 열지 않음) ----
$tries = 0
$snap = [N3d]::Snapshot([ref]$tries)
$sess = $snap | Group-Object Session | Sort-Object { [int]$_.Name } | ForEach-Object { "s$($_.Name)=$($_.Count)" }
"1.snapshot processes=$($snap.Count) tries=$tries create_time_zero=$(@($snap | Where-Object { $_.Create -eq 0 }).Count) by_session=" + ($sess -join ',')
"1.snapshot create_time_zero_names=" + ((@($snap | Where-Object { $_.Create -eq 0 }) | ForEach-Object { "$($_.Pid):$($_.Name)" }) -join ',')
$getp = @{}; Get-Process | ForEach-Object { $getp[[uint32]$_.Id] = $_.SessionId }
$mis = @($snap | Where-Object { $getp.ContainsKey($_.Pid) -and $getp[$_.Pid] -ne $_.Session }).Count
"1.snapshot_vs_getprocess session_mismatch=$mis"

# ---- 2. 내 세션 안의 '내 계정 아닌' 프로세스(세션 사용자로 보면 내 것으로 잡히는 것) ----
$werr = 0
$wts = [N3d]::WtsSids([ref]$werr)
$mySess = (Get-Process -Id $PID).SessionId
"2.my_session=$mySess wts_err=$werr wts_processes=$($wts.Count)"
$inMine = @($snap | Where-Object { $_.Session -eq $mySess })
$notOwn = @($inMine | Where-Object { -not $wts.ContainsKey($_.Pid) -or $wts[$_.Pid] -ne $ownSid })
"2.my_session_processes=$($inMine.Count) own_sid=$($inMine.Count - $notOwn.Count) not_own_or_unreadable=$($notOwn.Count)"
"2.my_session_not_own_names=" + (($notOwn | Group-Object Name | Sort-Object Name | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')
$s0own = @($snap | Where-Object { $_.Session -eq 0 -and $wts.ContainsKey($_.Pid) -and $wts[$_.Pid] -eq $ownSid })
"2.session0_processes_with_OWN_sid=$($s0own.Count) names=" + (($s0own | ForEach-Object { $_.Name }) -join ',')
$otherSess = @($snap | Where-Object { $_.Session -ne 0 -and $_.Session -ne $mySess })
"2.processes_in_other_nonzero_sessions=$($otherSess.Count) names=" + (($otherSess | Group-Object Name | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')

# ---- 3. 세션 목록과 세션 사용자 이름(일반 권한으로 남의 세션도 읽히나) ----
$serr = 0
$sl = [N3d]::Sessions([ref]$serr)
"3.sessions err=$serr count=$($sl.Count)"
foreach ($s in $sl) {
  "3.session id=$($s.Id) station=$($s.Station) state=$($s.State) user=$(Hide-Name $s.User) user_err=$($s.UserErr) domain=$(Hide-Dom $s.Domain) dom_err=$($s.DomErr) processes=$(@($snap | Where-Object { $_.Session -eq $s.Id }).Count)"
}

# ---- 4. 이름 → SID(LookupAccountNameW): 세션 사용자 이름으로 SID를 얻을 때의 모호함 ----
$mine = $sl | Where-Object { $_.Id -eq $mySess } | Select-Object -First 1
$cands = [ordered]@{
  'session_domain\user' = "$($mine.Domain)\$($mine.User)";
  'session_user_only'   = "$($mine.User)";
  'upper_user_only'     = "$($mine.User)".ToUpper();
  'user_trailing_dot'   = "$($mine.User).";
  'user_trailing_space' = "$($mine.User) ";
  'pc_name_only'        = "$pc";
  'pc\pc'               = "$pc\$pc";
  'SYSTEM'              = 'SYSTEM';
  'LocalService'        = 'LocalService';
  'NT AUTHORITY\LOCAL SERVICE' = 'NT AUTHORITY\LOCAL SERVICE';
  'NT SERVICE\EventLog' = 'NT SERVICE\EventLog';
  'NT SERVICE\sumun-collector' = 'NT SERVICE\sumun-collector';
  'Users'               = 'Users';
  'Administrator'       = 'Administrator';
  'DWM-1'               = 'Window Manager\DWM-1';
  'UMFD-1'              = 'Font Driver Host\UMFD-1';
  'empty'               = '';
}
foreach ($k in $cands.Keys) {
  $use = 0; $dom = $null; $e = 0
  $r = [N3d]::Lookup($cands[$k], [ref]$use, [ref]$dom, [ref]$e)
  "4.lookup[$k] sid=$(Hide-Sid $r) use=$use dom=$(Hide-Dom $dom) err=$e"
}

# ---- 5. SCM 서비스 목록: 서비스 PID·시작 계정·세션 ----
foreach ($t in @(@{n='WIN32'; v=0x30}, @{n='ALL'; v=0x3FF})) {
  $e = 0
  $svcs = [N3d]::Services($t.v, [ref]$e)
  $run = @($svcs | Where-Object { $_.State -eq 4 -and $_.Pid -ne 0 })
  "5.services[$($t.n)] err=$e total=$($svcs.Count) running_with_pid=$($run.Count) cfg_err=$(@($svcs | Where-Object { $_.CfgErr -ne 0 }).Count) cfg_err_codes=" + ((@($svcs | Where-Object { $_.CfgErr -ne 0 }) | Group-Object CfgErr | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')
  "5.start_names[$($t.n)]=" + (($svcs | Group-Object { Hide-Start $_.StartName } | Sort-Object Count -Descending | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ' | ')
  "5.types[$($t.n)]=" + (($svcs | Group-Object { '0x{0:X}' -f $_.Type } | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')
  if ($t.n -eq 'ALL') { $all = $svcs }
}
$byPid = @{}; foreach ($s in $snap) { $byPid[$s.Pid] = $s }
$svcPids = @{}; foreach ($s in @($all | Where-Object { $_.State -eq 4 -and $_.Pid -ne 0 })) { $svcPids[$s.Pid] = $true }
# 사용자 서비스(템플릿에서 나온 인스턴스 — 이름 끝 _xxxx, 종류 0x50/0x60/0xD0/0xE0 류)
$userSvc = @($all | Where-Object { ($_.Type -band 0x40) -ne 0 -and $_.State -eq 4 -and $_.Pid -ne 0 })
"5.user_services_running=$($userSvc.Count)"
foreach ($u in $userSvc | Select-Object -First 12) {
  $p = $byPid[$u.Pid]
  $tok = if ($wts.ContainsKey($u.Pid)) { Hide-Sid $wts[$u.Pid] } else { '?' }
  "5.user_service name=$($u.Name -replace '_[0-9a-f]+$','_<n>') type=0x$('{0:X}' -f $u.Type) start_name=$(Hide-Start $u.StartName) pid_session=$(if ($p) { $p.Session } else { '?' }) token_sid=$tok"
}
$svcNonZero = @($all | Where-Object { $_.State -eq 4 -and $_.Pid -ne 0 -and $byPid.ContainsKey($_.Pid) -and $byPid[$_.Pid].Session -ne 0 })
"5.running_services_in_session_ge1=$($svcNonZero.Count) start_names=" + (($svcNonZero | Group-Object { Hide-Start $_.StartName } | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ' | ')
$s0 = @($snap | Where-Object { $_.Session -eq 0 -and $_.Pid -ne 0 -and $_.Pid -ne 4 })
$s0notSvc = @($s0 | Where-Object { -not $svcPids.ContainsKey($_.Pid) })
"5.session0_processes=$($s0.Count) service_pids=$($s0.Count - $s0notSvc.Count) not_service=$($s0notSvc.Count)"
"5.session0_not_service_names=" + (($s0notSvc | Group-Object Name | Sort-Object Count -Descending | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')
# 시작 계정 글자 꼴(대소문자·도메인 표기) — 같은 계정이 여러 글자로
"5.start_name_spellings=" + ((@($all | Where-Object { $_.StartName -match '(?i)local|network|system' }) | Group-Object StartName -CaseSensitive | ForEach-Object { "[$($_.Name)]x$($_.Count)" }) -join ' ')

# ---- 6. Kernel-Process 매니페스트: 시작 이벤트(1)의 판·칸 ----
$xml = [xml](& wevtutil gp Microsoft-Windows-Kernel-Process /ge:true /gm:true /f:xml 2>$null)
if ($xml) {
  $evs = $xml.provider.events.event | Where-Object { $_.value -eq '1' -or $_.value -eq '2' }
  foreach ($ev in $evs) {
    $tid = $ev.template
    $tpl = $xml.provider.templates.template | Where-Object { $_.tid -eq $tid }
    $fields = ($tpl.data | ForEach-Object { "$($_.name):$($_.inType -replace 'win:','')" }) -join ','
    "6.kp_event id=$($ev.value) version=$($ev.version) keywords=$($ev.keywords) template=$tid fields=$fields"
  }
} else { '6.kp_manifest = 읽지 못함' }

# ---- 7. 프로세스 생성 시각 해상도·PID 재사용 간격(짧은 cmd 300개) ----
$rec = New-Object System.Collections.Generic.List[object]
for ($i = 0; $i -lt 300; $i++) {
  $p = [Diagnostics.Process]::Start((New-Object Diagnostics.ProcessStartInfo -Property @{ FileName = "$env:SystemRoot\System32\cmd.exe"; Arguments = '/c exit'; UseShellExecute = $false; CreateNoWindow = $true }))
  $p.WaitForExit()
  $rec.Add([pscustomobject]@{ Pid = $p.Id; Start = $p.StartTime.ToFileTimeUtc(); Exit = $p.ExitTime.ToFileTimeUtc() })
  $p.Dispose()
}
$starts = $rec | ForEach-Object { $_.Start }
$frac = @($starts | ForEach-Object { $_ % 10000 } | Sort-Object -Unique).Count
$deltas = for ($i = 1; $i -lt $rec.Count; $i++) { $rec[$i].Start - $rec[$i - 1].Start }
"7.spawned=$($rec.Count) distinct_pids=$(@($rec | Select-Object -ExpandProperty Pid -Unique).Count) distinct_sub_ms_parts=$frac min_start_gap_100ns=$(($deltas | Measure-Object -Minimum).Minimum) equal_start_times=$(@($starts | Group-Object | Where-Object Count -gt 1).Count)"
$gaps = @()
$last = @{}
foreach ($r in $rec) {
  if ($last.ContainsKey($r.Pid)) { $gaps += ($r.Start - $last[$r.Pid].Exit) }
  $last[$r.Pid] = $r
}
if ($gaps.Count) { "7.pid_reuse count=$($gaps.Count) min_exit_to_reuse_ms=$([math]::Round((($gaps | Measure-Object -Minimum).Minimum)/10000,3)) max_ms=$([math]::Round((($gaps | Measure-Object -Maximum).Maximum)/10000,3))" } else { '7.pid_reuse count=0' }

# ---- 정리 ----
$left = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$PID" | Where-Object { $_.Name -eq 'cmd.exe' }).Count
"cleanup.child_cmd_left=$left"
