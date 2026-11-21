# [WID-7 probe] Title and owner PID of the current foreground window (read only). Output UTF-8 JSON.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class F {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
$h = [F]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256
[void][F]::GetWindowText($h, $sb, 256)
$procId = [uint32]0
[void][F]::GetWindowThreadProcessId($h, [ref]$procId)
ConvertTo-Json -Compress @{ hwnd = [int64]$h; title = $sb.ToString(); pid = $procId }
