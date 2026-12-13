# [NET-8 검토] 일반 권한 실측: SystemProcessIdInformation(NtQuerySystemInformation 정보 번호 88 — 프로세스를 열지 않음)이 PID → 전체 실행 파일 경로를 주는지.
# - 프로세스를 만들지도 열지도 않는다. 목록(정보 번호 5)에서 PID 몇 개를 골라 88로 묻기만 한다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net8-review\net8-path.ps1
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class N8P {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int len, out int need);
  // 목록: (pid, 세션, 이름)
  public static List<Tuple<long, int, string>> List() {
    int size = 1 << 20;
    for (int k = 0; k < 8; k++) {
      IntPtr b = Marshal.AllocHGlobal(size);
      try {
        int need; int st = NtQuerySystemInformation(5, b, size, out need);
        if (st == unchecked((int)0xC0000004)) { size = Math.Max(need, size * 2) + 65536; continue; }
        if (st < 0) throw new Exception("NTSTATUS " + st.ToString("x"));
        var o = new List<Tuple<long, int, string>>(); long off = 0;
        while (true) {
          int next = Marshal.ReadInt32(b, (int)off);
          int len = (ushort)Marshal.ReadInt16(b, (int)off + 56);
          IntPtr p = Marshal.ReadIntPtr(b, (int)off + 64);
          string name = p == IntPtr.Zero ? "" : Marshal.PtrToStringUni(p, len / 2);
          o.Add(Tuple.Create(Marshal.ReadInt64(b, (int)off + 80), Marshal.ReadInt32(b, (int)off + 100), name));
          if (next == 0) break; off += next;
        }
        return o;
      } finally { Marshal.FreeHGlobal(b); }
    }
    throw new Exception("size");
  }
  // 88: SYSTEM_PROCESS_ID_INFORMATION { HANDLE pid; UNICODE_STRING name; } — (상태, 필요 바이트, 경로)
  public static string Path(long pid, int cap) {
    IntPtr s = Marshal.AllocHGlobal(24); IntPtr nb = Marshal.AllocHGlobal(cap);
    try {
      Marshal.WriteInt64(s, 0, pid);
      Marshal.WriteInt16(s, 8, 0); Marshal.WriteInt16(s, 10, (short)cap); Marshal.WriteInt32(s, 12, 0);
      Marshal.WriteIntPtr(s, 16, nb);
      int need; int st = NtQuerySystemInformation(88, s, 24, out need);
      int len = (ushort)Marshal.ReadInt16(s, 8); int max = (ushort)Marshal.ReadInt16(s, 10);
      string t = st >= 0 ? Marshal.PtrToStringUni(nb, len / 2) : "";
      return "st=0x" + st.ToString("x8") + " len=" + len + " max=" + max + " path=" + t;
    } finally { Marshal.FreeHGlobal(s); Marshal.FreeHGlobal(nb); }
  }
}
'@
$l = [N8P]::List()
$me = $PID
$pick = @()
$pick += $l | Where-Object { $_.Item1 -eq 4 }
$pick += $l | Where-Object { $_.Item3 -eq 'Registry' } | Select-Object -First 1
$pick += $l | Where-Object { $_.Item3 -eq 'lsass.exe' } | Select-Object -First 1
$pick += $l | Where-Object { $_.Item3 -eq 'svchost.exe' -and $_.Item2 -eq 0 } | Select-Object -First 1
$pick += $l | Where-Object { $_.Item3 -eq 'csrss.exe' } | Select-Object -First 1
$pick += $l | Where-Object { $_.Item1 -eq $me }
$pick += $l | Where-Object { $_.Item3 -eq 'explorer.exe' } | Select-Object -First 1
foreach ($t in $pick) { "pid=$($t.Item1) sess=$($t.Item2) name=$($t.Item3) | big: $([N8P]::Path($t.Item1, 1024)) | small4: $([N8P]::Path($t.Item1, 4))" }
# 없는 PID(끝난 PID 흉내)
"pid=999999999 | $([N8P]::Path(999999999, 1024))"
# 전체에서 경로를 못 얻은 수
$fail = 0; $okc = 0
foreach ($t in $l) { if ($t.Item1 -eq 0) { continue }; $r = [N8P]::Path($t.Item1, 2048); if ($r.StartsWith('st=0x0')) { $okc++ } else { $fail++ } }
"all ok=$okc fail=$fail"
