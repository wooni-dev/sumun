# [WID-6 probe] Read names (tooltips) of 'sumun' notification icons, including hidden (overflow) icons, without mouse or keyboard.
# The hidden-icons chevron is opened with a UI Automation pattern (Invoke / ExpandCollapse / Toggle), read, then closed the same way.
# ASCII only: PowerShell 5.1 reads BOM-less UTF-8 in the ANSI code page. Output is UTF-8 JSON.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$ALL = [System.Windows.Automation.Condition]::TrueCondition
$root = $A::RootElement
$tray = $root.FindFirst($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ClassNameProperty, 'Shell_TrayWnd')))
function Names {
  $out = New-Object System.Collections.ArrayList
  foreach ($e in $tray.FindAll($T::Descendants, $ALL)) {
    if ($e.Current.AutomationId -eq 'NotifyItemIcon' -and $e.Current.Name -like 'sumun*') { [void]$out.Add(@{ name = $e.Current.Name; where = 'taskbar' }) }
  }
  foreach ($w in $root.FindAll($T::Children, $ALL)) {
    if ($w.Current.ClassName -like '*Overflow*') {
      foreach ($e in $w.FindAll($T::Descendants, $ALL)) {
        if ($e.Current.Name -like 'sumun*' -and $e.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) { [void]$out.Add(@{ name = $e.Current.Name; where = 'overflow' }) }
      }
    }
  }
  return ,$out
}
function Chevron {
  foreach ($e in $tray.FindAll($T::Descendants, $ALL)) {
    if ($e.Current.ClassName -eq 'SystemTray.NormalButton' -and $e.Current.AutomationId -eq 'SystemTrayIcon') { return $e }
  }
  return $null
}
function Press($e) {
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return 'invoke' }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) {
    if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse() } else { $p.Expand() }; return 'expandcollapse'
  }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return 'toggle' }
  return 'none'
}
$first = Names
if ($first.Count) { ConvertTo-Json -Compress -Depth 4 @{ found = $true; opened = $false; hits = $first }; exit }
$c = Chevron
if (-not $c) { ConvertTo-Json -Compress @{ found = $false; chevron = $false }; exit }
$how = Press $c
Start-Sleep -Milliseconds 900
$hits = Names
$closed = Press $c
ConvertTo-Json -Compress -Depth 4 @{ found = ($hits.Count -gt 0); opened = $true; how = $how; closedBy = $closed; hits = $hits }
