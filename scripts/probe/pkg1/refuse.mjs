// [PKG-1] 실측(E660, O31 실제 클라이언트 = 릴리스 exe를 사람이 켜듯 직접 실행):
// 웹뷰 조종 설정마다 (1) 20초 안에 종료 코드 3 (2) 그동안 프록시 포트 연결 0 (3) 안내 창(제목 "sumun", 보이는 최상위 창)이 보이는지.
// 평범한 인자(--enable-logging)는 프록시 포트가 열려야 한다. 레지스트리·시스템 프록시는 건드리지 않는다.
// 실행: node scripts/probe/pkg1/refuse.mjs   (target/release/sumun.exe가 있어야 함 — npm test의 PKG-T가 만든다)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve('target/release/sumun.exe');
if (!existsSync(exe)) throw new Error('target/release/sumun.exe 없음');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const connects = (port) => new Promise((r) => { const k = net.connect({ host: '127.0.0.1', port }); k.on('connect', () => { k.destroy(); r(true); }); k.on('error', () => r(false)); setTimeout(() => { k.destroy(); r(false); }, 500); });

const PS = `param([int]$ProcId)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class PkgW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public static List<string> Of(uint want) { var r = new List<string>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want && IsWindowVisible(h)) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); r.Add(sb.ToString()); } return true; }, IntPtr.Zero); return r; }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
ConvertTo-Json -Compress -InputObject @([PkgW]::Of([uint32]$ProcId))`;
const psFile = path.join(os.tmpdir(), `pkg1-win-${process.pid}.ps1`);
writeFileSync(psFile, `﻿${PS}`, 'utf8');
const windows = (pid) => { const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile, '-ProcId', String(pid)], { encoding: 'utf8' }); try { return JSON.parse(r.stdout.trim() || '[]'); } catch { return []; } };

async function run(name, extraEnv) {
  const port = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pkg1-probe-'));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^webview2_/i.test(k)) env[k] = v;
  Object.assign(env, { WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir }, extraEnv);
  const t0 = Date.now();
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  let code = null;
  child.on('exit', (c) => { code = c ?? -1; });
  let portOpened = false;
  let titles = [];
  while (code === null && Date.now() - t0 < 20000) {
    if (await connects(port)) { portOpened = true; break; }
    if (!titles.length) titles = windows(child.pid);
    await sleep(300);
  }
  const ms = Date.now() - t0;
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  const r = { name, exitCode: code, ms, portOpened, windows: titles };
  console.log(JSON.stringify(r));
  return r;
}

const results = [];
for (const [name, e] of [
  ['한 줄표', { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '-remote-debugging-port=9333' }],
  ['빗금', { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '/remote-debugging-port=9333' }],
  ['따옴표', { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '"--remote-debugging-port=9333"' }],
  ['기본 --', { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' }],
  ['스크립트 디버거', { WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER: 'x' }],
]) {
  const r = await run(name, e);
  results.push(r.exitCode === 3 && !r.portOpened && r.windows.includes('sumun'));
}
const plain = await run('평범한 인자', { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--enable-logging' });
results.push(plain.portOpened);
rmSync(psFile, { force: true });
const left = spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq sumun.exe', '/NH'], { encoding: 'utf8' }).stdout.includes('sumun.exe');
console.log(results.every(Boolean) ? '결과: 모두 OK' : `결과: 실패 ${JSON.stringify(results)}`, `· 남은 sumun ${left ? '있음' : '0'}`);
process.exit(results.every(Boolean) ? 0 : 1);
