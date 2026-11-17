// [WID-2] main 닫기 = 트레이로 숨김, 트레이 왼쪽 클릭 = main 다시 보이기(wid-cases WD22 ②, WE7, 결정 WJ6 (나)) — 새 동작
// 실제 앱을 직접 켜고(원격 디버깅·임시 웹뷰 폴더) user32로 이 프로세스의 최상위 창(숨은 창 포함)을 읽는다.
// 트레이 클릭은 OS 알림 영역 대신 tray-icon 창에 같은 콜백 메시지(6002, WM_LBUTTONUP)를 보내 같은 Rust 길을 탄다(WJ13 (가)). 실제 클릭은 실측(O31)에서.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build, curl, sleep, waitFor, connectResult } from '../core/_app.mjs';
import { launch, mainRows } from './_nav.mjs';

const PS = `param([int]$ProcId, [string]$Close = '', [string]$Tray = '')
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class Wid2 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static List<IntPtr> Of(uint want) { var r = new List<IntPtr>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) r.Add(h); return true; }, IntPtr.Zero); return r; }
}
'@
$out = @()
foreach ($h in [Wid2]::Of([uint32]$ProcId)) {
  $t = New-Object System.Text.StringBuilder 256; [void][Wid2]::GetWindowText($h, $t, 256)
  $c = New-Object System.Text.StringBuilder 256; [void][Wid2]::GetClassName($h, $c, 256)
  $v = [Wid2]::IsWindowVisible($h)
  if ($Close -ne '' -and $t.ToString() -eq $Close -and $v) { [void][Wid2]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
  if ($Tray -ne '' -and $c.ToString() -eq 'tray_icon_app') { [void][Wid2]::PostMessage($h, 6002, [IntPtr]::Zero, [IntPtr][int]$Tray) }
  $out += @{ title = $t.ToString(); cls = $c.ToString(); visible = $v }
}
ConvertTo-Json -Compress -InputObject @($out)`;

// PowerShell 5.1이 UTF-8 파일을 읽게 BOM을 붙인다(소스에는 숨은 문자를 글자 그대로 두지 않는다)
const BOM = String.fromCharCode(0xfeff);
function wins(pid, { close = '', tray = '' } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2-ps-'));
  const f = path.join(dir, 'w.ps1');
  writeFileSync(f, BOM + PS, 'utf8');
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, '-ProcId', String(pid), ...(close ? ['-Close', close] : []), ...(tray ? ['-Tray', tray] : [])], { encoding: 'utf8' });
    try { return JSON.parse(r.stdout.trim() || '[]'); } catch { return []; }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// 127.0.0.1:port에서 듣는 프로세스 번호(이번에 켠 앱 — 포트는 실행마다 새로 고름)
function pidOfPort(port) {
  const out = spawnSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).stdout;
  const line = out.split(/\r?\n/).find((l) => new RegExp(`\\s127\\.0\\.0\\.1:${port}\\s+\\S+\\s+LISTENING\\s+\\d+`).test(l));
  return line ? Number(line.trim().split(/\s+/).pop()) : null;
}
const alive = (pid) => spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid));
const mainVisible = (pid) => wins(pid).some((w) => w.title === 'sumun' && w.visible);
const WM_LBUTTONUP = '514';

test('WD22·WE7: main을 닫으면 트레이로 숨고(프로세스·프록시·기록 그대로), 트레이 왼쪽 클릭으로 다시 보인다', async () => {
  const exe = build();
  const seen = [];
  const dest = http.createServer((req, res) => { seen.push(req.url); res.end('ok'); });
  await new Promise((r) => dest.listen(0, '127.0.0.1', r));
  const app = await launch(exe);
  try {
    const pid = pidOfPort(app.port);
    assert.ok(pid, `긍정 전제: 프록시 포트 ${app.port}의 프로세스`);
    // 긍정 전제: 닫기 전 main이 보이고 프록시 포트가 열려 있음
    await waitFor(async () => mainVisible(pid), 10000, 'main 보임');
    assert.equal(await connectResult('127.0.0.1', app.port), 'connected');
    assert.equal(wins(pid).filter((w) => w.cls === 'tray_icon_app').length, 1, '이 프로세스의 트레이 창 1개');
    wins(pid, { close: 'sumun' });
    await waitFor(async () => !mainVisible(pid), 5000, 'main 숨음');
    await sleep(3000);
    assert.equal(alive(pid), true, '닫은 뒤에도 프로세스 살아 있음(트레이로 숨김)');
    assert.equal(wins(pid).filter((w) => w.cls === 'tray_icon_app').length, 1, '트레이 창 그대로');
    assert.equal(await connectResult('127.0.0.1', app.port), 'connected', '프록시 포트 그대로');
    const r = await curl(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${dest.address().port}/wid2-hidden`]);
    assert.equal(r.code, '200', '숨은 동안에도 중계');
    assert.deepEqual(seen, ['/wid2-hidden']);
    await waitFor(async () => (await mainRows(app.main)).some((t) => t.includes('/wid2-hidden')), 5000, '숨은 main 기록에 줄');
    wins(pid, { tray: WM_LBUTTONUP });
    await waitFor(async () => mainVisible(pid), 5000, '트레이 왼쪽 클릭 → main 다시 보임');
  } finally {
    try { await app.close(); } finally { dest.closeAllConnections(); dest.close(); }
  }
});
