# [WID-3 review] Window probe helper (ASCII only). Reads window state with user32, sends real mouse/keyboard input.
# Does not change system settings. Restores the cursor position after click/drag.
# Usage:
#   win3.ps1 -Action styles -ProcId <pid> [-Title <t>] [-Op close|minimize|restore]
#   win3.ps1 -Action fg
#   win3.ps1 -Action click -X <x> -Y <y>
#   win3.ps1 -Action rclick -X <x> -Y <y>
#   win3.ps1 -Action drag -X <x> -Y <y> -DX <dx> -DY <dy>
#   win3.ps1 -Action keys -Text <text>
#   win3.ps1 -Action esc
#   win3.ps1 -Action form -Out <file> -Seconds <n>     (test window "WID3-FG" with a text box; writes box text to Out)
param([string]$Action, [int]$ProcId = 0, [string]$Title = '', [string]$Op = '', [int]$X = 0, [int]$Y = 0, [int]$DX = 0, [int]$DY = 0, [string]$Text = '', [string]$Out = '', [int]$Seconds = 30)
Add-Type @'
using System;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class W3 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint data; public uint dwFlags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] i, int size);
  public static List<IntPtr> Of(uint want) {
    var r = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want && (IsWindowVisible(h) || IsIconic(h))) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
  static void Mouse(uint flags) { var i = new INPUT[1]; i[0].type = 0; i[0].u.mi.dwFlags = flags; SendInput(1, i, Marshal.SizeOf(typeof(INPUT))); }
  public static void Click(int x, int y, bool right) {
    POINT o; GetCursorPos(out o);
    SetCursorPos(x, y); Thread.Sleep(80);
    Mouse(right ? 0x0008u : 0x0002u); Thread.Sleep(60); Mouse(right ? 0x0010u : 0x0004u); Thread.Sleep(150);
    if (!right) SetCursorPos(o.X, o.Y);
  }
  public static void Drag(int x, int y, int dx, int dy) {
    POINT o; GetCursorPos(out o);
    SetCursorPos(x, y); Thread.Sleep(80); Mouse(0x0002u); Thread.Sleep(150);
    for (int k = 1; k <= 10; k++) { SetCursorPos(x + dx * k / 10, y + dy * k / 10); Thread.Sleep(30); }
    Thread.Sleep(100); Mouse(0x0004u); Thread.Sleep(200);
    SetCursorPos(o.X, o.Y);
  }
  public static void Keys(string s) {
    foreach (char c in s) {
      var i = new INPUT[2];
      i[0].type = 1; i[0].u.ki.wScan = c; i[0].u.ki.dwFlags = 0x0004;
      i[1].type = 1; i[1].u.ki.wScan = c; i[1].u.ki.dwFlags = 0x0004 | 0x0002;
      SendInput(2, i, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(40);
    }
  }
  public static void Esc() {
    var i = new INPUT[2];
    i[0].type = 1; i[0].u.ki.wVk = 0x1B;
    i[1].type = 1; i[1].u.ki.wVk = 0x1B; i[1].u.ki.dwFlags = 0x0002;
    SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static string TitleOf(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
}
'@
[void][W3]::SetProcessDPIAware()

if ($Action -eq 'styles') {
  $fg = [W3]::GetForegroundWindow()
  $res = @()
  foreach ($h in [W3]::Of([uint32]$ProcId)) {
    $t = [W3]::TitleOf($h)
    $ex = [int64][W3]::GetWindowLongPtr($h, -20)
    $st = [int64][W3]::GetWindowLongPtr($h, -16)
    $aff = [uint32]0
    [void][W3]::GetWindowDisplayAffinity($h, [ref]$aff)
    $r = New-Object W3+RECT
    [void][W3]::GetWindowRect($h, [ref]$r)
    if ($Title -ne '' -and $t -eq $Title) {
      if ($Op -eq 'close') { [void][W3]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
      if ($Op -eq 'minimize') { [void][W3]::ShowWindow($h, 6) }
      if ($Op -eq 'restore') { [void][W3]::ShowWindow($h, 9) }
    }
    $res += [pscustomobject]@{
      title = $t; visible = [W3]::IsWindowVisible($h); iconic = [W3]::IsIconic($h)
      x = $r.L; y = $r.T; w = ($r.R - $r.L); h = ($r.B - $r.T)
      onMonitor = ([W3]::MonitorFromWindow($h, 0) -ne [IntPtr]::Zero)
      topmost = [bool]($ex -band 0x8); toolwindow = [bool]($ex -band 0x80); appwindow = [bool]($ex -band 0x40000)
      noactivate = [bool]($ex -band 0x08000000); transparent = [bool]($ex -band 0x20); layered = [bool]($ex -band 0x80000)
      caption = [bool]($st -band 0x00C00000); sysmenu = [bool]($st -band 0x00080000); popup = [bool]($st -band 0x80000000)
      owner = ([W3]::GetWindow($h, 4) -ne [IntPtr]::Zero); affinity = $aff; foreground = ($h -eq $fg)
    }
  }
  # PS 5.1: ConvertTo-Json -InputObject @(objects) turns objects into strings, so join items by hand
  '[' + (($res | ForEach-Object { $_ | ConvertTo-Json -Compress }) -join ',') + ']'
}
elseif ($Action -eq 'fg') {
  $h = [W3]::GetForegroundWindow(); $p = [uint32]0; [void][W3]::GetWindowThreadProcessId($h, [ref]$p)
  ConvertTo-Json -Compress -InputObject ([pscustomobject]@{ title = [W3]::TitleOf($h); pid = $p })
}
elseif ($Action -eq 'click') { [W3]::Click($X, $Y, $false); 'ok' }
elseif ($Action -eq 'rclick') { [W3]::Click($X, $Y, $true); 'ok' }
elseif ($Action -eq 'drag') { [W3]::Drag($X, $Y, $DX, $DY); 'ok' }
elseif ($Action -eq 'keys') { [W3]::Keys($Text); 'ok' }
elseif ($Action -eq 'esc') { [W3]::Esc(); 'ok' }
elseif ($Action -eq 'form') {
  Add-Type -AssemblyName System.Windows.Forms
  $f = New-Object System.Windows.Forms.Form
  $f.Text = 'WID3-FG'; $f.StartPosition = 'Manual'; $f.Left = 40; $f.Top = 40; $f.Width = 360; $f.Height = 160
  # TopMost so the real click lands on this window, not on whatever the user has open
  $f.TopMost = $true
  $f.Add_Shown({ $f.TopMost = $true; $f.Activate() })
  $tb = New-Object System.Windows.Forms.TextBox
  $tb.Left = 10; $tb.Top = 10; $tb.Width = 320
  $f.Controls.Add($tb)
  $tm = New-Object System.Windows.Forms.Timer
  $tm.Interval = 300
  $start = Get-Date
  $tm.Add_Tick({ [System.IO.File]::WriteAllText($Out, $tb.Text); if (((Get-Date) - $start).TotalSeconds -gt $Seconds) { $f.Close() } })
  $tm.Start()
  [void]$f.ShowDialog()
}
