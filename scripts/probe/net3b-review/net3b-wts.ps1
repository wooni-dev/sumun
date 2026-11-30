# NET-3b 보안 검토(2026-11-30) 추가 실험 — 일반 권한, 읽기만.
# WTSEnumerateProcessesExW(수준 1)가 일반 권한 호출자에게 다른 계정 프로세스의 사용자 SID를 주는지 센다
# (수집기가 프로세스를 열지 않고 PID → 계정을 얻을 수 있는 길인지의 재료). SID 값은 출력하지 않고 종류별 수만.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3b-review\net3b-wts.ps1
$own = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class W3b {
  [DllImport("wtsapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern bool WTSEnumerateProcessesExW(IntPtr srv, ref uint level, uint session, out IntPtr info, out uint count);
  [DllImport("wtsapi32.dll")] static extern bool WTSFreeMemoryExW(int cls, IntPtr p, uint n);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode)] static extern bool ConvertSidToStringSidW(IntPtr sid, out IntPtr s);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  // WTS_PROCESS_INFO_EXW: SessionId, ProcessId, pProcessName, pUserSid, NumberOfThreads, HandleCount, PagefileUsage, PeakPagefileUsage,
  // WorkingSetSize, PeakWorkingSetSize, UserTime(LARGE_INTEGER), KernelTime(LARGE_INTEGER)
  public static List<string> Run(out int err) {
    var r = new List<string>(); uint level = 1; IntPtr info; uint n; err = 0;
    if (!WTSEnumerateProcessesExW(IntPtr.Zero, ref level, 0xFFFFFFFE, out info, out n)) { err = Marshal.GetLastWin32Error(); return r; }
    int size = IntPtr.Size == 8 ? 64 : 48;
    int sidOff = IntPtr.Size == 8 ? 16 : 12;
    int sessOff = 0, pidOff = 4;
    for (int i = 0; i < n; i++) {
      IntPtr p = new IntPtr(info.ToInt64() + (long)i * size);
      uint sess = (uint)Marshal.ReadInt32(p, sessOff); uint pid = (uint)Marshal.ReadInt32(p, pidOff);
      IntPtr sid = Marshal.ReadIntPtr(p, sidOff);
      string s = "NULL";
      if (sid != IntPtr.Zero) { IntPtr str; if (ConvertSidToStringSidW(sid, out str)) { s = Marshal.PtrToStringUni(str); LocalFree(str); } else s = "?"; }
      r.Add(sess + "|" + pid + "|" + s);
    }
    WTSFreeMemoryExW(1, info, n);
    return r;
  }
}
'@
$err = 0
$rows = [W3b]::Run([ref]$err)
"8.wts_enum err=$err processes=$($rows.Count)"
$kinds = @{}
foreach ($r in $rows) {
  $sid = ($r -split '\|')[2]
  $k = switch -regex ($sid) {
    "^$([regex]::Escape($own))$" { 'OWN'; break }
    '^S-1-5-18$' { 'SYSTEM'; break }
    '^S-1-5-19$' { 'LOCAL_SERVICE'; break }
    '^S-1-5-20$' { 'NETWORK_SERVICE'; break }
    '^S-1-5-90-' { 'DWM(S-1-5-90-*)'; break }
    '^S-1-5-96-' { 'UMFD(S-1-5-96-*)'; break }
    '^S-1-5-80-' { 'SERVICE_VIRTUAL(S-1-5-80-*)'; break }
    '^S-1-5-21-' { 'OTHER_LOCAL_OR_DOMAIN_USER'; break }
    '^NULL$' { 'NULL'; break }
    default { 'OTHER' }
  }
  $kinds[$k] = 1 + [int]$kinds[$k]
}
foreach ($k in ($kinds.Keys | Sort-Object)) { "8.wts_sid_kind[$k] = $($kinds[$k])" }
# 세션 0에 있는 내 계정 프로세스 수(세션 0 = 서비스라고 볼 수 없는 예)
$s0own = @($rows | Where-Object { ($_ -split '\|')[0] -eq '0' -and ($_ -split '\|')[2] -eq $own }).Count
"8.session0_processes_of_OWN = $s0own"
