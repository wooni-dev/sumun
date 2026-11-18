param([string]$Role = 'parent', [string]$Name = '', [int]$HoldMs = 4000)
# [WID-2b 검토] 이름 있는 커널 객체(뮤텍스·이벤트)의 선점·이름 공간 실험. 레지스트리·인증서·네트워크는 건드리지 않는다.
# parent: 자식 PowerShell(같은 사용자·같은 세션)에게 이름을 먼저 잡게 한 뒤, 같은 이름으로 만들어 보고 결과 코드를 적는다.
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Ns {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateMutexW(IntPtr a, bool own, string n);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateEventW(IntPtr a, bool manual, bool init, string n);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr OpenMutexW(uint acc, bool inh, string n);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] public static extern bool ProcessIdToSessionId(uint pid, out uint s);
  public static string Try(string kind, string n) {
    IntPtr h = kind == "event" ? CreateEventW(IntPtr.Zero, true, false, n) : CreateMutexW(IntPtr.Zero, false, n);
    int e = Marshal.GetLastWin32Error();
    string r = (h == IntPtr.Zero ? "fail" : "ok") + " err=" + e;
    if (h != IntPtr.Zero) CloseHandle(h);
    return r;
  }
}
'@
if ($Role -eq 'hold') {
  # 자식: 이름을 잡고 HoldMs 동안 들고 있다(선점하는 "다른 프로그램" 역할)
  $kind, $n = $Name.Split('|', 2)
  if ($kind -eq 'event') { $h = [Ns]::CreateEventW([IntPtr]::Zero, $true, $false, $n) } else { $h = [Ns]::CreateMutexW([IntPtr]::Zero, $false, $n) }
  "held $kind $n handle=$h"
  Start-Sleep -Milliseconds $HoldMs
  [void][Ns]::CloseHandle($h)
  exit 0
}
$s = [uint32]0; [void][Ns]::ProcessIdToSessionId([uint32]$PID, [ref]$s)
"session=$s"
$r = Get-Random
$local = "Local\sumun-wid2b-review-$r"
$global = "Global\sumun-wid2b-review-$r"
$bare = "sumun-wid2b-review-bare-$r"
$localE = "Local\sumun-wid2b-review-ev-$r"
"1 alone   mutex $local : " + [Ns]::Try('mutex', $local)
"2 alone   mutex $global : " + [Ns]::Try('mutex', $global)
$self = $MyInvocation.MyCommand.Path
foreach ($case in @(@('mutex', 'mutex', $local), @('event', 'mutex', $localE), @('mutex', 'mutex', $bare))) {
  $holdKind, $tryKind, $n = $case
  $p = Start-Process powershell.exe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $self, '-Role', 'hold', '-Name', "$holdKind|$n", '-HoldMs', '4000') -PassThru -WindowStyle Hidden
  Start-Sleep -Milliseconds 2000
  "3 squatted by other process ($holdKind) then CreateMutex $n : " + [Ns]::Try($tryKind, $n)
  $p.WaitForExit()
  "4 after squatter exits CreateMutex $n : " + [Ns]::Try($tryKind, $n)
}
# 같은 이름이 Local과 접두사 없는 이름에서 같은 객체인가(세션 이름 공간)
$h = [Ns]::CreateMutexW([IntPtr]::Zero, $false, $bare)
"5 bare name opened as Local\ : " + [Ns]::Try('mutex', "Local\$bare")
[void][Ns]::CloseHandle($h)
