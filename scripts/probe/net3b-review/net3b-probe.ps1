# NET-3b/NET-3c 보안 검토(별도 컨텍스트 검토 에이전트, 2026-11-30) — 일반 권한, PC 설정을 바꾸지 않는다.
# 하는 일:
#  1. 공급자 GUID 등록만 시도(EventRegister — 쓰지 않음, 바로 해제): Kernel-Process·DNS-Client·Kernel-Network(전제: NET-1에서 거부)
#     그리고 지금 이 PC의 어떤 세션이 그 공급자를 켜 두었는지(IsEnabled)
#  2. 한 방향(outbound) 파이프에서 서버가 읽지 않고 클라이언트 신원을 알 수 있는지(ImpersonateNamedPipeClient) —
#     클라이언트 SQOS 기본·Anonymous·Identification·Impersonation. 세션 ID·PID도
#  3. 내 프로세스의 보안 설명자(다른 계정 — LOCAL SERVICE 등 — 이 내 프로세스를 열 수 있는지의 재료)
#  4. 서비스 계정별 서비스 수, 실행 중인 LOCAL SERVICE 서비스의 서비스 SID 종류
#  5. sc.exe showsid sumun-collector(이름에서 계산되는 서비스 SID — 등록 안 해도 나옴)
#  6. PID 재사용: 짧은 프로세스 300개(cmd /c exit)의 PID
#  7. 일반 권한 logman query -ets 줄 수, whoami /priv 특권 이름
# 출력에서 내 SID는 OWN, 로그온 SID는 LOGON_SID로 가린다. 끝에 남은 검토 파이프 수를 출력한다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3b-review\net3b-probe.ps1
$ErrorActionPreference = 'Continue'
$own = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function Hide([string]$s) {
  $s = $s.Replace($own, 'OWN')
  return ($s -replace 'S-1-5-5-\d+-\d+', 'LOGON_SID')
}

Add-Type -AssemblyName System.Core
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class R3b {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateNamedPipeW(string n, uint o, uint m, uint mx, uint ob, uint ib, uint t, IntPtr sa);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ConnectNamedPipe(IntPtr h, IntPtr ov);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool ImpersonateNamedPipeClient(IntPtr h);
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool RevertToSelf();
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenThreadToken(IntPtr th, uint a, bool self, out IntPtr t);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentThread();
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(IntPtr t, int c, IntPtr b, int l, out int r);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr s);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetNamedPipeClientProcessId(IntPtr h, out uint p);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetNamedPipeClientSessionId(IntPtr h, out uint s);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  [DllImport("advapi32.dll")] static extern uint GetSecurityInfo(IntPtr h, int ty, uint i, IntPtr o, IntPtr g, IntPtr d, IntPtr s, out IntPtr sd);
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint r, uint i, out IntPtr s, IntPtr l);

  static string Sid(IntPtr p) { IntPtr s; if (!ConvertSidToStringSidW(p, out s)) return "?"; string r = Marshal.PtrToStringUni(s); LocalFree(s); return r; }
  static string TokUser(IntPtr t) {
    IntPtr b = Marshal.AllocHGlobal(1024); int n;
    try { if (!GetTokenInformation(t, 1, b, 1024, out n)) return "err" + Marshal.GetLastWin32Error(); return Sid(Marshal.ReadIntPtr(b)); }
    finally { Marshal.FreeHGlobal(b); }
  }
  static int TokLevel(IntPtr t) {
    IntPtr b = Marshal.AllocHGlobal(16); int n;
    try { if (!GetTokenInformation(t, 9, b, 16, out n)) return -Marshal.GetLastWin32Error(); return Marshal.ReadInt32(b); }
    finally { Marshal.FreeHGlobal(b); }
  }
  // sqos: 0xFFFFFFFF = SQOS 없음(기본), 그 밖은 SECURITY_SQOS_PRESENT | 값
  public static string Probe(string name, uint sqos) {
    IntPtr s = CreateNamedPipeW(name, 0x2 | 0x80000, 0x8, 1, 4096, 0, 0, IntPtr.Zero); // OUTBOUND|FIRST, REJECT_REMOTE
    if (s == new IntPtr(-1)) return "server_create_err=" + Marshal.GetLastWin32Error();
    uint f = sqos == 0xFFFFFFFF ? 0u : (0x00100000u | sqos);
    IntPtr c = CreateFileW(name, 0x80000000, 0, IntPtr.Zero, 3, f, IntPtr.Zero);
    if (c == new IntPtr(-1)) { int e0 = Marshal.GetLastWin32Error(); CloseHandle(s); return "client_open_err=" + e0; }
    ConnectNamedPipe(s, IntPtr.Zero); int ce = Marshal.GetLastWin32Error();
    uint pid = 0, sess = 0;
    bool okp = GetNamedPipeClientProcessId(s, out pid);
    bool oks = GetNamedPipeClientSessionId(s, out sess);
    bool imp = ImpersonateNamedPipeClient(s); int ie = imp ? 0 : Marshal.GetLastWin32Error();
    string user = "-"; int lvl = -999; int oe = 0;
    if (imp) {
      IntPtr t;
      if (OpenThreadToken(GetCurrentThread(), 0x8, true, out t)) { user = TokUser(t); lvl = TokLevel(t); CloseHandle(t); }
      else oe = Marshal.GetLastWin32Error();
      RevertToSelf();
    }
    CloseHandle(c); CloseHandle(s);
    return "connect_lasterr=" + ce + " client_pid_ok=" + okp + " pid_is_self=" + (pid == (uint)System.Diagnostics.Process.GetCurrentProcess().Id) +
      " session_ok=" + oks + " session=" + sess + " impersonate_ok=" + imp + " imp_err=" + ie +
      " open_thread_token_err=" + oe + " token_user=" + user + " imp_level=" + lvl;
  }
  public static string ProcSd() {
    IntPtr sd; uint r = GetSecurityInfo(GetCurrentProcess(), 6, 0x4 | 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out sd);
    if (r != 0) return "err" + r;
    IntPtr s; if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, 0x4 | 0x10, out s, IntPtr.Zero)) return "conv_err";
    string x = Marshal.PtrToStringUni(s); LocalFree(s); LocalFree(sd); return x;
  }
}
'@

# 1. 공급자 등록만
$provs = [ordered]@{
  'Kernel-Process' = '22FB2CD6-0E7B-422B-A0C7-2FAD1FD0E716'
  'DNS-Client'     = '1C95126E-7EEA-49A9-A3FE-A378B03DDB4D'
  'Kernel-Network' = '7DD42A49-5329-4832-8DFD-43D979153A88'
}
foreach ($k in $provs.Keys) {
  try {
    $p = New-Object System.Diagnostics.Eventing.EventProvider ([Guid]$provs[$k])
    $en = $p.IsEnabled()
    $p.Dispose()
    "1.register[$k] ok=True enabled_by_some_session_now=$en"
  } catch {
    $m = $_.Exception.InnerException; if (-not $m) { $m = $_.Exception }
    "1.register[$k] ok=False err=$($m.Message)"
  }
}

# 2. 한 방향 파이프 클라이언트 신원
$rand = [guid]::NewGuid().ToString('N').Substring(0, 8)
$cases = [ordered]@{ 'default' = [uint32]::MaxValue; 'anonymous' = [uint32]0; 'identification' = [uint32]0x10000; 'impersonation' = [uint32]0x20000 }
foreach ($k in $cases.Keys) {
  $n = "\\.\pipe\sumun-net3b-review-$rand-$k"
  "2.outbound_identity[$k] " + (Hide ([R3b]::Probe($n, $cases[$k])))
}

# 3. 내 프로세스 보안 설명자
"3.own_process_sd = " + (Hide ([R3b]::ProcSd()))

# 4. 서비스 계정별 수, LOCAL SERVICE 서비스 SID 종류
$svcs = @(Get-CimInstance Win32_Service)
$svcs | Group-Object { $n = "$($_.StartName)"; if ($n -match '^(LocalSystem|NT AUTHORITY\\LocalService|NT AUTHORITY\\NetworkService)$') { $n } elseif ($n -eq '') { '(empty-driver/none)' } else { 'OTHER' } } |
  ForEach-Object { "4.services_by_account[$($_.Name)] total=$($_.Count) running=$(@($_.Group | Where-Object State -eq 'Running').Count)" }
$lsRun = @($svcs | Where-Object { $_.StartName -eq 'NT AUTHORITY\LocalService' -and $_.State -eq 'Running' })
$types = @{}
foreach ($s in $lsRun) {
  $t = (sc.exe qsidtype $s.Name | Select-String 'SERVICE_SID_TYPE') -replace '.*:\s*', ''
  if (-not $t) { $t = '?' }
  $types[$t] = 1 + [int]$types[$t]
}
foreach ($k in $types.Keys) { "4.localservice_running_sidtype[$k] = $($types[$k])" }
$shared = @($lsRun | Group-Object ProcessId | Where-Object Count -gt 1).Count
"4.localservice_running_processes=$(@($lsRun | Select-Object -Unique ProcessId).Count) processes_hosting_2plus_services=$shared"

# 5. 서비스 SID(이름에서 계산)
"5.showsid = " + ((sc.exe showsid sumun-collector | Where-Object { $_ -match 'SID|STATUS' }) -join ' | ')

# 6. PID 재사용
$ids = New-Object System.Collections.Generic.List[int]
for ($i = 0; $i -lt 300; $i++) {
  $psi = New-Object Diagnostics.ProcessStartInfo 'cmd.exe', '/c exit'
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $pr = [Diagnostics.Process]::Start($psi); $pr.WaitForExit(); $ids.Add($pr.Id); $pr.Dispose()
}
$seen = @{}; $reuse = 0; $minGap = [int]::MaxValue
for ($i = 0; $i -lt $ids.Count; $i++) {
  if ($seen.ContainsKey($ids[$i])) { $reuse++; $g = $i - $seen[$ids[$i]]; if ($g -lt $minGap) { $minGap = $g } }
  $seen[$ids[$i]] = $i
}
if ($minGap -eq [int]::MaxValue) { $minGap = 'none' }
"6.pid_reuse spawned=300 distinct=$($seen.Count) reused=$reuse min_spawns_between_reuse=$minGap"

# 7. 일반 권한으로 보이는 ETW 세션 수, 특권 이름
$lq = @(logman query -ets 2>&1)
"7.logman_query_ets_lines=$($lq.Count) exit=$LASTEXITCODE"
$priv = @(whoami /priv | Select-String '^Se\w+' | ForEach-Object { ($_ -split '\s+')[0] })
"7.own_privileges = " + ($priv -join ',')

# 정리 확인
$left = @([IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_ -like '*sumun-net3b-review*' }).Count
"cleanup.remaining_review_pipes = $left"
