# [WID-2 실측] 실제 Windows 알림 영역의 sumun 트레이 단추를 UI Automation으로 읽고 실제 마우스로 누른다(결정 WJ13 (나) 한 번).
# 이 파일은 ASCII만 쓴다(PowerShell 5.1이 BOM 없는 UTF-8을 다른 코드 페이지로 읽음) — 한글 메뉴 이름은 인자로 받는다.
# 사용: -Do read            : 'sumun'이 든 알림 영역 단추 이름(툴팁)과 위치(overflow 여부) 출력(JSON)
#       -Do click -Button left|right : 그 단추 가운데를 실제 마우스로 누름(SetCursorPos + mouse_event)
#       -Do menu -Name <글자> : 열린 팝업 메뉴에서 그 이름 항목을 Invoke
param([string]$Do = 'read', [string]$Button = 'left', [string]$Name = '')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
}
'@
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$root = $A::RootElement
function Find-Sumun {
  $tray = $root.FindFirst($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd')))
  foreach ($e in $tray.FindAll($T::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($e.Current.Name -like 'sumun*') { return @{ el = $e; where = 'taskbar' } }
  }
  foreach ($w in $root.FindAll($T::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($w.Current.ClassName -like '*Overflow*') {
      foreach ($e in $w.FindAll($T::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
        if ($e.Current.Name -like 'sumun*') { return @{ el = $e; where = 'overflow' } }
      }
    }
  }
  return $null
}
function Open-Overflow {
  $tray = $root.FindFirst($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd')))
  foreach ($e in $tray.FindAll($T::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($e.Current.ClassName -eq 'SystemTray.NormalButton' -and $e.Current.AutomationId -like '*Chevron*') {
      $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 700; return $true
    }
  }
  return $false
}
$f = Find-Sumun
$opened = $false
if (-not $f) { $opened = Open-Overflow; $f = Find-Sumun }
if ($Do -eq 'read') {
  if (-not $f) { ConvertTo-Json -Compress @{ found = $false; opened = $opened }; exit }
  ConvertTo-Json -Compress @{ found = $true; name = $f.el.Current.Name; where = $f.where; opened = $opened }
} elseif ($Do -eq 'click') {
  if (-not $f) { ConvertTo-Json -Compress @{ found = $false }; exit }
  $r = $f.el.Current.BoundingRectangle
  $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
  [void][M]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 150
  if ($Button -eq 'right') { [M]::mouse_event(0x0008, 0, 0, 0, [IntPtr]::Zero); [M]::mouse_event(0x0010, 0, 0, 0, [IntPtr]::Zero) }
  else { [M]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero); [M]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero) }
  ConvertTo-Json -Compress @{ found = $true; x = $x; y = $y; where = $f.where }
} elseif ($Do -eq 'menu') {
  Start-Sleep -Milliseconds 500
  $menus = $root.FindAll($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, '#32768')))
  $names = @()
  foreach ($m in $menus) {
    foreach ($it in $m.FindAll($T::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)))) {
      $names += $it.Current.Name
      if ($it.Current.Name -eq $Name) { $it.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); ConvertTo-Json -Compress @{ invoked = $true; items = $names }; exit }
    }
  }
  ConvertTo-Json -Compress @{ invoked = $false; items = $names; menus = $menus.Count }
}
