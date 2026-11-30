# [NET-3b] 실측(구현 전, 일반 권한): 다른 계정 거르기를 "로그온 세션 번호"로 할 수 있는지에 필요한 사실
# - (계획 밖 사전 실측 — E번호 없음) R1: 파이프 서버가 GetNamedPipeClientSessionId로 클라이언트의 세션 번호를 얻는가(서버→클라이언트 한 방향 파이프, 같은 PC)
#        R2: NtQuerySystemInformation(SystemProcessInformation)이 일반 권한에서 모든 프로세스의 세션 번호를 주는가
#        R3: 그 값이 ProcessIdToSessionId와 같은가(ProcessIdToSessionId가 실패하는 프로세스 수도)
# - 바꾸는 것 없음. 임시 파이프 \\.\pipe\sumun-net3b-probe-<난수>는 끝에 닫는다. 사용자 이름·SID·주소를 출력하지 않는다(N40)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File D:\secretary\sumun\scripts\probe\net3b-session.ps1
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class S {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateNamedPipeW(string n, uint open, uint mode, uint max, uint o, uint i, uint t, IntPtr sa);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ConnectNamedPipe(IntPtr h, IntPtr ov);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetNamedPipeClientSessionId(IntPtr h, out uint s);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetNamedPipeClientProcessId(IntPtr h, out uint p);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ProcessIdToSessionId(uint pid, out uint s);
  [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int len, out int ret);

  public static string Pipe() {
    string name = @"\\.\pipe\sumun-net3b-probe-" + Guid.NewGuid().ToString("N").Substring(0, 8);
    // PIPE_ACCESS_OUTBOUND(2) | FIRST(0x80000), BYTE|WAIT|REJECT_REMOTE(8)
    IntPtr srv = CreateNamedPipeW(name, 0x2 | 0x80000, 0x8, 1, 4096, 0, 0, IntPtr.Zero);
    if (srv == new IntPtr(-1)) return "pipe_create_err=" + Marshal.GetLastWin32Error();
    IntPtr cli = CreateFileW(name, 0x80000000, 0, IntPtr.Zero, 3, 0, IntPtr.Zero);
    int openErr = cli == new IntPtr(-1) ? Marshal.GetLastWin32Error() : 0;
    bool conn = ConnectNamedPipe(srv, IntPtr.Zero);
    int connErr = conn ? 0 : Marshal.GetLastWin32Error(); // 535 = ERROR_PIPE_CONNECTED(정상)
    uint sid, cpid, mine;
    bool okS = GetNamedPipeClientSessionId(srv, out sid);
    int errS = okS ? 0 : Marshal.GetLastWin32Error();
    bool okP = GetNamedPipeClientProcessId(srv, out cpid);
    ProcessIdToSessionId(GetCurrentProcessId(), out mine);
    if (cli != new IntPtr(-1)) CloseHandle(cli);
    CloseHandle(srv);
    return string.Format("R1 open_err={0} connect_err={1} client_session_ok={2} err={3} client_session==my_session:{4} client_pid==my_pid:{5}",
      openErr, connErr, okS, errS, okS && sid == mine, okP && cpid == GetCurrentProcessId());
  }

  public static string Snapshot() {
    int len = 1 << 20, ret;
    IntPtr buf = IntPtr.Zero;
    int st = 0;
    for (int i = 0; i < 6; i++) {
      buf = Marshal.AllocHGlobal(len);
      st = NtQuerySystemInformation(5, buf, len, out ret);
      if (st == 0) break;
      Marshal.FreeHGlobal(buf); buf = IntPtr.Zero;
      len = Math.Max(len * 2, ret + 65536);
    }
    if (buf == IntPtr.Zero) return "R2 nt_status=0x" + st.ToString("x");
    // SYSTEM_PROCESS_INFORMATION(x64): NextEntryOffset@0, UniqueProcessId@80, SessionId@100
    var sessions = new SortedDictionary<uint, int>();
    int n = 0, p2sFail = 0, p2sDiff = 0;
    int off = 0;
    while (true) {
      IntPtr e = new IntPtr(buf.ToInt64() + off);
      uint next = (uint)Marshal.ReadInt32(e, 0);
      uint pid = (uint)Marshal.ReadInt64(e, 80);
      uint ses = (uint)Marshal.ReadInt32(e, 100);
      n++;
      int c; sessions.TryGetValue(ses, out c); sessions[ses] = c + 1;
      uint s2;
      if (pid != 0) {
        if (!ProcessIdToSessionId(pid, out s2)) p2sFail++;
        else if (s2 != ses) p2sDiff++;
      }
      if (next == 0) break;
      off += (int)next;
    }
    Marshal.FreeHGlobal(buf);
    uint mine; ProcessIdToSessionId(GetCurrentProcessId(), out mine);
    var parts = new List<string>();
    foreach (var kv in sessions) parts.Add((kv.Key == mine ? "MINE" : kv.Key.ToString()) + ":" + kv.Value);
    return string.Format("R2 processes={0} by_session=[{1}]\nR3 ProcessIdToSessionId_fail={2} differ_from_snapshot={3}",
      n, string.Join(" ", parts), p2sFail, p2sDiff);
  }
}
'@
[S]::Pipe()
[S]::Snapshot()
$left = @([System.IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_ -like '*sumun-net3b-probe-*' }).Count
"cleanup remaining_probe_pipes=$left"
