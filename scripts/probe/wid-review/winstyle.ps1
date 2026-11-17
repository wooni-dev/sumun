# [WID 검토] 프로세스 PID의 보이는 최상위 창들: 제목, 확장 스타일(늘 위·도구 창·활성화 안 함·클릭 투과), 화면 캡처 차단(표시 친화도), 앞 창 여부.
# 실행: powershell -NoProfile -File scripts/probe/wid-review/winstyle.ps1 -ProcId <PID> [-Close <제목>]
# -Close를 주면 그 제목의 창에 WM_CLOSE를 보낸다(창 닫기 버튼과 같음). 읽기 외에 시스템 설정을 바꾸지 않는다.
param([int]$ProcId, [string]$Close = '')
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class WidW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<IntPtr> Of(uint want) {
    var r = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want && IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
}
'@
$fg = [WidW]::GetForegroundWindow()
$out = @()
foreach ($h in [WidW]::Of([uint32]$ProcId)) {
  $sb = New-Object System.Text.StringBuilder 256
  [void][WidW]::GetWindowText($h, $sb, 256)
  $ex = [int64][WidW]::GetWindowLongPtr($h, -20)
  $aff = [uint32]0
  [void][WidW]::GetWindowDisplayAffinity($h, [ref]$aff)
  $t = $sb.ToString()
  if ($Close -ne '' -and $t -eq $Close) { [void][WidW]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
  $out += [pscustomobject]@{ title = $t; topmost = [bool]($ex -band 0x8); toolwindow = [bool]($ex -band 0x80); noactivate = [bool]($ex -band 0x08000000); transparent = [bool]($ex -band 0x20); layered = [bool]($ex -band 0x80000); affinity = $aff; foreground = ($h -eq $fg) }
}
ConvertTo-Json -Compress -InputObject @($out)
