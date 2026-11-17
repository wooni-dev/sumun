# [WID-3 probe] Real mouse click on the sumun tray icon, safely.
# 1) If the icon is not in a VISIBLE overflow window (TopLevelWindowForOverflowXamlIsland) or on the taskbar, click the "show hidden icons" chevron once.
# 2) Wait up to 4 s for a 'sumun*' button. 3) Click ONLY if WindowFromPoint at the button center belongs to the shell (explorer) process.
# Restores the cursor after a left click. No keyboard input. ASCII only. Output: UTF-8 JSON.
# Usage: trayclick.ps1 -Button left|right
param([string]$Button = 'right')
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Tc {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string name);
  public static uint PidOf(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
}
'@
[void][Tc]::SetProcessDPIAware()
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$ALL = [System.Windows.Automation.Condition]::TrueCondition
$root = $A::RootElement
$shellPid = [Tc]::PidOf([Tc]::FindWindow('Shell_TrayWnd', $null))
function TrayWnd { $root.FindFirst($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd'))) }
function Find-Sumun {
  foreach ($e in (TrayWnd).FindAll($T::Descendants, $ALL)) { if ($e.Current.AutomationId -eq 'NotifyItemIcon' -and $e.Current.Name -like 'sumun*') { return @{ el = $e; where = 'taskbar' } } }
  foreach ($w in $root.FindAll($T::Children, $ALL)) {
    if ($w.Current.ClassName -like '*Overflow*' -and [Tc]::IsWindowVisible([IntPtr]$w.Current.NativeWindowHandle)) {
      foreach ($e in $w.FindAll($T::Descendants, $ALL)) { if ($e.Current.Name -like 'sumun*' -and $e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) { return @{ el = $e; where = 'overflow' } } }
    }
  }
  return $null
}
function Click-At([int]$x, [int]$y, [bool]$right) {
  [void][Tc]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 120
  if ($right) { [Tc]::mouse_event(0x0008, 0, 0, 0, [IntPtr]::Zero); [Tc]::mouse_event(0x0010, 0, 0, 0, [IntPtr]::Zero) }
  else { [Tc]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero); [Tc]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero) }
}
function Shell-At([int]$x, [int]$y) { $p = New-Object Tc+POINT; $p.X = $x; $p.Y = $y; return ([Tc]::PidOf([Tc]::WindowFromPoint($p)) -eq $shellPid) }
$orig = New-Object Tc+POINT; [void][Tc]::GetCursorPos([ref]$orig)
$opened = $false
$hit = Find-Sumun
if (-not $hit) {
  foreach ($e in (TrayWnd).FindAll($T::Descendants, $ALL)) {
    if (-not $opened -and $e.Current.ClassName -eq 'SystemTray.NormalButton' -and $e.Current.AutomationId -eq 'SystemTrayIcon') {
      $r = $e.Current.BoundingRectangle; $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
      if (Shell-At $x $y) { Click-At $x $y $false; $opened = $true }
    }
  }
  for ($k = 0; $k -lt 20 -and -not $hit; $k++) { Start-Sleep -Milliseconds 200; $hit = Find-Sumun }
}
if (-not $hit) { [void][Tc]::SetCursorPos($orig.X, $orig.Y); ConvertTo-Json -Compress @{ found = $false; opened = $opened }; exit }
$r = $hit.el.Current.BoundingRectangle; $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
if (-not (Shell-At $x $y)) { [void][Tc]::SetCursorPos($orig.X, $orig.Y); ConvertTo-Json -Compress @{ found = $true; clicked = $false; reason = 'not shell at point'; x = $x; y = $y }; exit }
Click-At $x $y ($Button -eq 'right')
if ($Button -ne 'right') { [void][Tc]::SetCursorPos($orig.X, $orig.Y) }
ConvertTo-Json -Compress @{ found = $true; clicked = $true; where = $hit.where; opened = $opened; x = $x; y = $y; name = $hit.el.Current.Name }
