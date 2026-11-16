// [APP-5] 실측: 드라이버 없이 직접 켠 앱이 WEBVIEW2_USER_DATA_FOLDER(임시 폴더)를 따르는지, 원격 디버깅 포트로 창 글자를 읽을 수 있는지.
// 따르면 테스트마다 자기 폴더를 써서 병렬 테스트끼리·실제 사용자 폴더와 부딪히지 않는다.
// 실행: node scripts/probe/app5-env.mjs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, sleep } from '../../test/core/_app.mjs';

const exe = build();
const P = await freePort();
const D = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'app5-wv-'));
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
const app = spawn(exe, [`--port=${P}`], { env, stdio: 'ignore' });
try {
  const list = await waitFor(async () => { try { const j = await (await fetch(`http://127.0.0.1:${D}/json/list`)).json(); return j.some((t) => t.type === 'page') ? j : null; } catch { return null; } }, 20000, 'CDP');
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const v = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.querySelector("[data-proxy-state]").textContent', returnByValue: true } })); });
  console.log('CDP 상태 글자:', v.result?.result?.value);
  ws.close();
  await sleep(1000);
  console.log('임시 폴더 내용:', JSON.stringify(readdirSync(dir)));
  const wmic = spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ? { $_.CommandLine -notmatch '--type=' } | % { $_.CommandLine }"], { encoding: 'utf8' });
  for (const l of wmic.stdout.split(/\r?\n/).filter((x) => x.includes(String(D)))) console.log('웹뷰 인자:', JSON.stringify(l.match(/--(remote-debugging[^\s"]*|user-data-dir=[^\s"]*)/g)));
} finally {
  spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(2000);
  console.log('임시 폴더 있음:', existsSync(dir), '— 지움');
  rmSync(dir, { recursive: true, force: true });
}
