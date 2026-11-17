# [WID-3 probe] Choose an item in the open tray popup menu by position, ONLY if that menu (#32768) belongs to the given process.
# Real keyboard input (Down x (Index+1), Enter) goes to the open menu. If no such menu of that process is open, nothing is sent.
# ASCII only. Output: UTF-8 JSON.
# Usage: menu.ps1 -ProcId <pid> -Index <n>
param([int]$ProcId = 0, [int]$Index = 0)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Mn {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
  public static void Key(byte vk) { keybd_event(vk, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(60); keybd_event(vk, 0, 2, IntPtr.Zero); System.Threading.Thread.Sleep(120); }
  public static uint MenuOwner() {
    uint owner = 0;
    EnumWindows((h, l) => { var sb = new System.Text.StringBuilder(64); GetClassName(h, sb, 64); if (sb.ToString() == "#32768" && IsWindowVisible(h)) { uint p; GetWindowThreadProcessId(h, out p); owner = p; return false; } return true; }, IntPtr.Zero);
    return owner;
  }
}
'@
$owner = 0
for ($t = 0; $t -lt 15 -and $owner -eq 0; $t++) { Start-Sleep -Milliseconds 200; $owner = [Mn]::MenuOwner() }
if ($owner -ne [uint32]$ProcId) { ConvertTo-Json -Compress @{ menu = $false; owner = $owner }; exit }
for ($i = 0; $i -le $Index; $i++) { [Mn]::Key(0x28) }
[Mn]::Key(0x0D)
ConvertTo-Json -Compress @{ menu = $true; owner = $owner; index = $Index }
