// [NET-4d] 실측 E786 [탐색](net4b-cases B27 ⓐ·L3): 디버그 앱이 도는 중에 그 폴더 이름을 바꿀 수 있는가, 바꾸면 옛 경로에 둔 가짜 sumun-collector.exe를 받는가.
// 디버그 판정은 "앱 옆 파일과 같은 파일"만 보므로(D8) 받으면 D8이 받아들인 범위(같은 사용자가 앱 옆 파일을 바꾸는 것)로 기록만 한다.
// 실행: node scripts/probe/net4d-rename.mjs — 커밋된 도우미(test/core/_app.mjs)만 쓴다
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, sleep, connectResult } from '../../test/core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'], {
  cwd: ROOT, env: { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
});
const exe = {};
for (const line of (r.stdout ?? '').split('\n')) {
  if (!line.startsWith('{')) continue;
  try { const m = JSON.parse(line); if (m.reason === 'compiler-artifact' && m.target?.kind?.includes('bin') && m.executable) exe[m.target.name] = m.executable; } catch {}
}
if (r.status !== 0 || !exe.sumun || !exe['sumun-collector']) throw new Error(`빌드 실패: ${r.status}`);

const kill = (pid) => spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
const rm = (d) => rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
const name = `\\\\.\\pipe\\sumun-net4d-rename-${process.pid}`;
const base = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-rename-'));
const A = path.join(base, 'app');
const A2 = path.join(base, 'app-moved');
mkdirSync(A);
copyFileSync(exe.sumun, path.join(A, 'sumun.exe'));
copyFileSync(exe['sumun-collector'], path.join(A, 'sumun-collector.exe'));

const port = await freePort();
const D = await freePort();
const lad = path.join(base, 'lad');
mkdirSync(lad);
const sp = path.join(lad, 'sysproxy.json');
writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: lad, WEBVIEW2_USER_DATA_FOLDER: path.join(lad, 'wv'), SUMUN_TEST_SYSPROXY: sp, SUMUN_TEST_COLLECTOR_PIPE: name };
const app = spawn(path.join(A, 'sumun.exe'), [`--port=${port}`], { env, stdio: 'ignore', cwd: base });
let fake;
try {
  const t = await waitFor(async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).find((p) => p.type === 'page' && p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html')); } catch { return null; } }, 30000, 'main 창');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let seq = 0;
  const pend = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); pend.get(j.id)?.(j); pend.delete(j.id); };
  const ev = (expression) => new Promise((ok) => { const id = ++seq; pend.set(id, (j) => ok(j.result?.result?.value)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
  await waitFor(async () => (await ev('typeof window.__TAURI_INTERNALS__?.invoke')) === 'function', 10000, 'invoke');
  const cs = async () => String(await ev("window.__TAURI_INTERNALS__.invoke('collector_state')"));
  console.log(`시작: ${await waitFor(async () => { const v = await cs(); return v.startsWith('수집기 없음') ? v : null; }, 10000, '수집기 없음')}`);
  let renamed = false;
  try {
    renameSync(A, A2);
    renamed = true;
    console.log(`폴더 이름 바꾸기: 성공 (${path.basename(A)} → ${path.basename(A2)})`);
  } catch (e) {
    console.log(`폴더 이름 바꾸기: 실패 ${e.code}`);
  }
  if (renamed) {
    mkdirSync(A);
    const fakeExe = path.join(A, 'sumun-collector.exe');
    copyFileSync(process.execPath, fakeExe);
    writeFileSync(path.join(A, 'fake.js'), `require('net').createServer((s) => { s.on('error', () => {}); s.write('{"sumun_collector":1}\\n'); }).listen(process.argv[2]);`, 'utf8');
    fake = spawn(fakeExe, [path.join(A, 'fake.js'), name], { stdio: 'ignore' });
    const t0 = Date.now();
    let last = '';
    while (Date.now() - t0 < 15000) {
      const v = await cs();
      if (v !== last) { console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s 옛 경로 가짜: ${v}`); last = v; }
      await sleep(200);
    }
  }
  ws.close();
} finally {
  if (fake) kill(fake.pid);
  kill(app.pid);
  await waitFor(async () => (await connectResult('127.0.0.1', port)) !== 'connected', 30000, '프록시 포트 닫힘');
  await sleep(1500);
  rm(base);
  console.log(`정리: ${existsSync(base) ? '남음' : '지움'}`);
}
