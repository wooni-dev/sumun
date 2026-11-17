# [WID-2 probe] Read the real sumun tray icon in the Windows notification area via UI Automation and click it with the real mouse (decision WJ13 (b), once).
# ASCII only: PowerShell 5.1 reads BOM-less UTF-8 in the ANSI code page. Korean menu names come in as arguments. Output is UTF-8 JSON.
# Usage: -Do read : names (tooltips) of notification icons starting with 'sumun', the chosen one (last = newest), place, offscreen
#        -Do click -Button left|right : open hidden icons if needed, then real mouse click at the chosen icon center
#        -Do menu -Name <text> : Invoke the item with that name in the open popup menu (lists what it saw)
#        -Do key -Index <n> : with the popup menu open (#32768), press Down n+1 times then Enter (real keyboard input).
#                             UIA showed no items inside the tray popup menu, so items are chosen by position.
#        -Do close -ProcId <n> : WM_CLOSE (same as the close button) to the visible 'sumun' window of that process
#        -Do visible -ProcId <n> : whether that process has a visible top-level window titled 'sumun'
param([string]$Do = 'read', [string]$Button = 'left', [string]$Name = '', [int]$ProcId = 0, [int]$Index = 0)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string name);
  public static void Key(byte vk) { keybd_event(vk, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(60); keybd_event(vk, 0, 2, IntPtr.Zero); System.Threading.Thread.Sleep(120); }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static int Titled(uint want, string title, bool close) { int n = 0; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var sb = new System.Text.StringBuilder(256); GetWindowText(h, sb, 256); if (p == want && IsWindowVisible(h) && sb.ToString() == title) { if (close) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); n++; } return true; }, IntPtr.Zero); return n; }
}
'@
if ($Do -eq 'key') {
  $menu = [IntPtr]::Zero
  for ($t = 0; $t -lt 15 -and $menu -eq [IntPtr]::Zero; $t++) { Start-Sleep -Milliseconds 200; $menu = [M]::FindWindow('#32768', $null) }
  if ($menu -eq [IntPtr]::Zero) { ConvertTo-Json -Compress @{ menu = $false }; exit }
  for ($i = 0; $i -le $Index; $i++) { [M]::Key(0x28) }
  [M]::Key(0x0D)
  ConvertTo-Json -Compress @{ menu = $true; index = $Index }; exit
}
if ($Do -eq 'close') { ConvertTo-Json -Compress @{ closed = [M]::Titled([uint32]$ProcId, 'sumun', $true) }; exit }
if ($Do -eq 'visible') { ConvertTo-Json -Compress @{ visible = ([M]::Titled([uint32]$ProcId, 'sumun', $false) -gt 0) }; exit }
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$ALL = [System.Windows.Automation.Condition]::TrueCondition
$root = $A::RootElement
function TrayWnd { $root.FindFirst($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd'))) }
function Find-All {
  $hits = New-Object System.Collections.ArrayList
  foreach ($e in (TrayWnd).FindAll($T::Descendants, $ALL)) {
    if ($e.Current.AutomationId -eq 'NotifyItemIcon' -and $e.Current.Name -like 'sumun*') { [void]$hits.Add(@{ el = $e; where = 'taskbar' }) }
  }
  foreach ($w in $root.FindAll($T::Children, $ALL)) {
    if ($w.Current.ClassName -like '*Overflow*') {
      foreach ($e in $w.FindAll($T::Descendants, $ALL)) {
        if ($e.Current.Name -like 'sumun*' -and $e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) { [void]$hits.Add(@{ el = $e; where = 'overflow' }) }
      }
    }
  }
  return ,$hits
}
function Open-Overflow {
  foreach ($e in (TrayWnd).FindAll($T::Descendants, $ALL)) {
    if ($e.Current.ClassName -eq 'SystemTray.NormalButton' -and $e.Current.AutomationId -eq 'SystemTrayIcon') {
      $r = $e.Current.BoundingRectangle
      [void][M]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 100
      [M]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero); [M]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
      Start-Sleep -Milliseconds 900; return $true
    }
  }
  return $false
}
$hits = Find-All
$names = @($hits | ForEach-Object { $_.el.Current.Name })
$pick = if ($hits.Count) { $hits[$hits.Count - 1] } else { $null }
if ($Do -eq 'read') {
  if (-not $pick) { ConvertTo-Json -Compress @{ found = $false }; exit }
  ConvertTo-Json -Compress @{ found = $true; name = $pick.el.Current.Name; where = $pick.where; offscreen = $pick.el.Current.IsOffscreen; all = $names }
} elseif ($Do -eq 'click') {
  $opened = $false
  if (-not $pick -or $pick.el.Current.IsOffscreen) { $opened = Open-Overflow; $hits = Find-All; $pick = if ($hits.Count) { $hits[$hits.Count - 1] } else { $null } }
  if (-not $pick) { ConvertTo-Json -Compress @{ found = $false; opened = $opened }; exit }
  $r = $pick.el.Current.BoundingRectangle
  $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
  [void][M]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 150
  if ($Button -eq 'right') { [M]::mouse_event(0x0008, 0, 0, 0, [IntPtr]::Zero); [M]::mouse_event(0x0010, 0, 0, 0, [IntPtr]::Zero) }
  else { [M]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero); [M]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero) }
  ConvertTo-Json -Compress @{ found = $true; x = $x; y = $y; where = $pick.where; opened = $opened; offscreen = $pick.el.Current.IsOffscreen }
} elseif ($Do -eq 'menu') {
  $seen = @()
  for ($try = 0; $try -lt 10; $try++) {
    Start-Sleep -Milliseconds 300
    foreach ($m in $root.FindAll($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, '#32768')))) {
      foreach ($it in $m.FindAll($T::Descendants, $ALL)) {
        $n = $it.Current.Name; $seen += ('{0}:{1}' -f $it.Current.ControlType.ProgrammaticName, $n)
        if ($n -eq $Name -or $n -like "$Name*") {
          $p = $null
          if ($it.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); ConvertTo-Json -Compress @{ invoked = $true; items = $seen }; exit }
        }
      }
    }
  }
  ConvertTo-Json -Compress @{ invoked = $false; items = $seen }
}
