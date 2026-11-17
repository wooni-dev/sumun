// [WID-3] user32로 한 프로세스의 최상위 창(숨은 창 포함)을 읽는다: 제목·클래스·보임·최소화·사각형(물리 픽셀)·확장 스타일·캡처 친화도·
// 클라이언트 원점·그 창이 있는 모니터의 작업 영역, 그리고 지금 앞 창. close를 주면 그 제목의 보이는 창에 WM_CLOSE(닫기 단추와 같음).
// 실제 마우스·키 입력은 보내지 않는다. 좌표가 배율로 바뀌지 않게 PowerShell을 DPI 인식으로 둔다. ps1은 ASCII만(+ BOM).
// 출력은 UTF-8로 — 그대로 두면 콘솔 코드 페이지로 나가 한글 제목("sumun 위젯")이 깨진다 [확인됨: WID-3 테스트 수정(사용자 허용)].
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PS = `param([int]$ProcId, [string]$Close = '')
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class Wid3 {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int cb; public RECT M; public RECT W; public uint F; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MI i);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<IntPtr> Of(uint want) { var r = new List<IntPtr>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) r.Add(h); return true; }, IntPtr.Zero); return r; }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[void][Wid3]::SetProcessDPIAware()
$out = @()
foreach ($h in [Wid3]::Of([uint32]$ProcId)) {
  $t = New-Object System.Text.StringBuilder 256; [void][Wid3]::GetWindowText($h, $t, 256)
  $c = New-Object System.Text.StringBuilder 256; [void][Wid3]::GetClassName($h, $c, 256)
  $v = [Wid3]::IsWindowVisible($h)
  $r = New-Object Wid3+RECT; [void][Wid3]::GetWindowRect($h, [ref]$r)
  $p = New-Object Wid3+POINT; [void][Wid3]::ClientToScreen($h, [ref]$p)
  $a = [uint32]0; [void][Wid3]::GetWindowDisplayAffinity($h, [ref]$a)
  $mi = New-Object Wid3+MI; $mi.cb = [System.Runtime.InteropServices.Marshal]::SizeOf($mi); [void][Wid3]::GetMonitorInfo([Wid3]::MonitorFromWindow($h, 2), [ref]$mi)
  if ($Close -ne '' -and $t.ToString() -eq $Close -and $v) { [void][Wid3]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
  $out += @{ hwnd = [int64]$h; title = $t.ToString(); cls = $c.ToString(); visible = $v; iconic = [Wid3]::IsIconic($h);
    x = $r.L; y = $r.T; w = $r.R - $r.L; h = $r.B - $r.T; cx = $p.X; cy = $p.Y; ex = [Wid3]::GetWindowLong($h, -20); aff = $a;
    wa = @{ x = $mi.W.L; y = $mi.W.T; w = $mi.W.R - $mi.W.L; h = $mi.W.B - $mi.W.T } }
}
ConvertTo-Json -Compress -Depth 4 -InputObject @{ fg = [int64][Wid3]::GetForegroundWindow(); wins = @($out) }`;

const BOM = String.fromCharCode(0xfeff);
export const EX = { TOPMOST: 0x8, TRANSPARENT: 0x20, TOOLWINDOW: 0x80, APPWINDOW: 0x40000, LAYERED: 0x80000, NOACTIVATE: 0x08000000 };

export function wins(pid, close = '') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid3-ps-'));
  const f = path.join(dir, 'w.ps1');
  writeFileSync(f, BOM + PS, 'utf8');
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, '-ProcId', String(pid), ...(close ? ['-Close', close] : [])], { encoding: 'utf8' });
    try { return JSON.parse(r.stdout.trim() || '{"fg":0,"wins":[]}'); } catch { return { fg: 0, wins: [], err: r.stdout + r.stderr }; }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 제목이 같은 창(여럿이면 보이는 것 먼저)
export const byTitle = (info, title) => info.wins.filter((w) => w.title === title).sort((a, b) => Number(b.visible) - Number(a.visible))[0] ?? null;

// 127.0.0.1:port에서 듣는 프로세스 번호(이번에 켠 앱)
export function pidOfPort(port) {
  const out = spawnSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).stdout;
  const line = out.split(/\r?\n/).find((l) => new RegExp(`\\s127\\.0\\.0\\.1:${port}\\s+\\S+\\s+LISTENING\\s+\\d+`).test(l));
  return line ? Number(line.trim().split(/\s+/).pop()) : null;
}
export const alive = (pid) => spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid));
