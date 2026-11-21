// [PKG 검토] 실측: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS의 원격 디버깅 인자 모양별로
// (1) 웹뷰가 실제로 CDP 포트를 여는지 (2) 창 상태 글자에 경고가 붙는지를 본다.
// 레지스트리·시스템 프록시는 건드리지 않는다. 빌드하지 않고 이미 있는 target/debug/sumun.exe를 쓴다.
// 실행: node scripts/probe/pkg-review/remote-debug-variants.mjs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve('target/debug/sumun.exe');
if (!existsSync(exe)) throw new Error('target/debug/sumun.exe 없음');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

async function cdpState(D, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const j = await (await fetch(`http://127.0.0.1:${D}/json/list`)).json();
      const page = j.find((t) => t.type === 'page' && t.url.startsWith('http://tauri.localhost/') && !t.url.includes('widget'));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
        for (let i = 0; i < 20; i++) {
          const v = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: i + 1, method: 'Runtime.evaluate', params: { expression: 'document.querySelector("[data-proxy-state]")?.textContent ?? ""', returnByValue: true } })); });
          const t = v.result?.result?.value ?? '';
          if (t.includes('켜짐') || t.includes('꺼짐')) { ws.close(); return t; }
          await sleep(250);
        }
        ws.close();
        return '(상태 글자 없음)';
      }
    } catch { /* 아직 안 열림 */ }
    await sleep(300);
  }
  return null;
}

const variants = [
  { name: 'Z 기본(대조)', key: 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', val: (D) => `--remote-debugging-port=${D}` },
  { name: 'A 한 줄표', key: 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', val: (D) => `-remote-debugging-port=${D}` },
  { name: 'B 빗금', key: 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', val: (D) => `/remote-debugging-port=${D}` },
  { name: 'C 따옴표', key: 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', val: (D) => `"--remote-debugging-port=${D}"` },
  { name: 'E 변수 이름 소문자(대조)', key: 'webview2_additional_browser_arguments', val: (D) => `--remote-debugging-port=${D}` },
];

for (const v of variants) {
  const P = await freePort();
  const D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pkgrev-wv-'));
  const env = {};
  for (const [k, x] of Object.entries(process.env)) if (!/^webview2_/i.test(k)) env[k] = x;
  env[v.key] = v.val(D);
  env.WEBVIEW2_USER_DATA_FOLDER = dir;
  const app = spawn(exe, [`--port=${P}`], { env, stdio: 'ignore' });
  let state;
  try {
    state = await cdpState(D, 20000);
  } finally {
    spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  await sleep(2000);
  const left = spawnSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process | ? { ($_.Name -ne 'powershell.exe') -and ($_.CommandLine -like '*${path.basename(dir)}*' -or $_.ProcessId -eq ${app.pid}) }).Count`], { encoding: 'utf8' }).stdout.trim();
  rmSync(dir, { recursive: true, force: true });
  console.log(JSON.stringify({ variant: v.name, envValue: v.val('D'), cdpOpened: state !== null, warned: state ? state.includes('원격 디버깅') : null, state, leftoverProcs: left }));
}
