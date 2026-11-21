// [PKG 검토] 실측: 같은 웹뷰 사용자 데이터 폴더를 쓰는 sumun 두 개(포트가 다름 — 한 번만 실행은 포트마다).
// 첫째만 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS에 원격 디버깅을 넣고, 둘째는 넣지 않는다.
// 둘째의 창이 첫째의 CDP 목록에 나타나는지(=경고 없이 디버깅되는지), 둘째가 아예 못 뜨는지 본다.
// 기본 폴더(%LOCALAPPDATA%\dev.sumun.app)는 쓰지 않고 임시 폴더를 두 프로세스에 함께 준다.
// 실행: node scripts/probe/pkg-review/shared-udf.mjs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve('target/debug/sumun.exe');
if (!existsSync(exe)) throw new Error('target/debug/sumun.exe 없음');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const baseEnv = {};
for (const [k, x] of Object.entries(process.env)) if (!/^webview2_/i.test(k)) baseEnv[k] = x;

async function evalIn(page, expr) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
  const v = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })); });
  ws.close();
  return v.result?.result?.value;
}

const dir = mkdtempSync(path.join(os.tmpdir(), 'pkgrev-shared-'));
const [P1, P2, D] = [await freePort(), await freePort(), await freePort()];
const a = spawn(exe, [`--port=${P1}`], { env: { ...baseEnv, WEBVIEW2_USER_DATA_FOLDER: dir, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}` }, stdio: 'ignore' });
let b;
let bExit = null;
try {
  // 첫째의 main 창이 뜰 때까지
  for (let i = 0; i < 60; i++) {
    try { const j = await (await fetch(`http://127.0.0.1:${D}/json/list`)).json(); if (j.some((t) => t.type === 'page' && t.url.startsWith('http://tauri.localhost/') && !t.url.includes('widget'))) break; } catch {}
    await sleep(300);
  }
  b = spawn(exe, [`--port=${P2}`], { env: { ...baseEnv, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: ['ignore', 'ignore', 'pipe'] });
  let bErr = '';
  b.stderr.on('data', (x) => { bErr += x; });
  b.on('exit', (c) => { bExit = c; });
  await sleep(8000);
  const j = await (await fetch(`http://127.0.0.1:${D}/json/list`)).json();
  const mains = j.filter((t) => t.type === 'page' && t.url.startsWith('http://tauri.localhost/') && !t.url.includes('widget'));
  const states = [];
  for (const p of mains) states.push(await evalIn(p, 'document.querySelector("[data-proxy-state]")?.textContent ?? ""'));
  console.log(JSON.stringify({ P1, P2, secondExited: bExit, secondStderr: bErr.trim(), mainPagesOnFirstCdp: mains.length, states }));
} finally {
  for (const p of [a, b]) if (p) spawnSync('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(2500);
  const left = spawnSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process | ? { ($_.Name -ne 'powershell.exe') -and ($_.CommandLine -like '*${path.basename(dir)}*' -or $_.ProcessId -in @(${a.pid},${b ? b.pid : 0})) }).Count`], { encoding: 'utf8' }).stdout.trim();
  rmSync(dir, { recursive: true, force: true });
  console.log('남은 프로세스 수:', left);
}
