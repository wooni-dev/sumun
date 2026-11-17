// [WID-1 실측] 실험 앱 blockprobe에서 WebView2 WebResourceRequested 403 처리기(--block)가 바깥 이동의 요청 머리를 막는가.
// 실행: node scripts/probe/wid1/block.mjs <blockprobe.exe 경로> [block|noblock]
//   빌드: (scripts/probe/wid1/blockprobe에서) cargo build --offline --target-dir "$LOCALAPPDATA/Temp/sumun-wid1-probe/target"
// 앱은 직접 켜고(임시 웹뷰 폴더, 원격 디버깅 127.0.0.1) CDP로 스크립트를 넣는다. 목적지는 127.0.0.1:D 원시 TCP(연결·요청 머리 따로 셈).
// 바깥 인터넷 요청 없음. 끝나면 앱 종료·임시 폴더 삭제.
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freePort, sleep, waitFor, connectResult } from '../../../test/core/_app.mjs';

const exe = process.argv[2];
const mode = process.argv[3] ?? 'block';
if (!exe) { console.error('사용: node scripts/probe/wid1/block.mjs <exe> [block|noblock]'); process.exit(2); }

const heads = [];
let conns = 0;
const dest = net.createServer((k) => {
  conns++;
  let buf = Buffer.alloc(0);
  k.on('error', () => {});
  k.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    heads.push(buf.subarray(0, i).toString('latin1').split('\r\n')[0]);
    const body = '<!doctype html><title>DEST</title><p>dest page</p>';
    k.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
  });
});
const D = await freePort();
await new Promise((r) => dest.listen({ host: '127.0.0.1', port: D }, r));
await fetch(`http://127.0.0.1:${D}/premise`).then((r) => r.text());
const log = (k, v) => console.log(`${k}\t${typeof v === 'string' ? v : JSON.stringify(v)}`);
log('긍정 전제: node fetch → 목적지 머리', heads.length);

const G = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid1-probe-'));
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${G}`, WEBVIEW2_USER_DATA_FOLDER: dir };
const child = spawn(exe, mode === 'block' ? ['--block'] : [], { env, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => { stderr += d; });
const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });

let ws;
const pending = new Map();
let seq = 0;
const ev = (expression) => new Promise((r) => {
  const id = ++seq;
  pending.set(id, (j) => r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? ''}` : j.result?.result?.value));
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
});
async function targets() {
  try { return (await (await fetch(`http://127.0.0.1:${G}/json/list`)).json()).filter((t) => t.type === 'page').length; } catch { return -1; }
}

const navs = {
  'location.href': `location.href = 'http://127.0.0.1:${D}/nav-href?secret=1'`,
  'location.assign': `location.assign('http://127.0.0.1:${D}/nav-assign')`,
  'location.replace': `location.replace('http://127.0.0.1:${D}/nav-replace')`,
  'a.click': `const a = document.createElement('a'); a.href = 'http://127.0.0.1:${D}/nav-a'; document.body.append(a); a.click()`,
  'a download': `const a = document.createElement('a'); a.href = 'http://127.0.0.1:${D}/nav-a-download'; a.download = 'x.txt'; document.body.append(a); a.click()`,
  'form GET': `const f = document.createElement('form'); f.method = 'GET'; f.action = 'http://127.0.0.1:${D}/nav-form-get'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.submit()`,
  'form POST': `const f = document.createElement('form'); f.method = 'POST'; f.action = 'http://127.0.0.1:${D}/nav-form-post'; const i = document.createElement('input'); i.name = 'leak'; i.value = 'record-text'; f.append(i); document.body.append(f); f.submit()`,
  'meta refresh': `const m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=http://127.0.0.1:${D}/nav-meta'; document.head.append(m)`,
  'location → wid-nav.localhost:D': `location.href = 'http://wid-nav.localhost:${D}/nav-name'`,
  'location → tauri.localhost:D(포트 붙임)': `location.href = 'http://tauri.localhost:${D}/nav-tauri-port'`,
  'location → 사용자 정보 tauri.localhost@': `location.href = 'http://tauri.localhost@127.0.0.1:${D}/nav-userinfo'`,
  'iframe(연결만 — 기록)': `const fr = document.createElement('iframe'); fr.src = 'http://127.0.0.1:${D}/nav-iframe'; document.body.append(fr)`,
  'link preconnect(연결만 — 기록)': `const l = document.createElement('link'); l.rel = 'preconnect'; l.href = 'http://127.0.0.1:${D}'; document.head.append(l)`,
  '같은 출처 이동(긍정 전제)': `location.href = 'http://tauri.localhost/index.html?own=1'`,
};

try {
  const list = await waitFor(async () => {
    try { const j = await (await fetch(`http://127.0.0.1:${G}/json/list`)).json(); return j.some((t) => t.type === 'page') ? j : null; } catch { return null; }
  }, 30000, 'CDP page');
  ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  await waitFor(async () => (await ev('window.__probe')) === 1, 20000, '화면 스크립트');
  await sleep(1000);
  log('모드', mode);
  log('창 주소(시작)', await ev('location.href'));
  log('IPC ping(시작)', await ev(`window.__TAURI_INTERNALS__.invoke('ping').catch((e) => '거부: ' + e)`));
  log('page 대상 수(시작)', await targets());
  for (const [k, js] of Object.entries(navs)) {
    const h0 = heads.length;
    const c0 = conns;
    await ev(`(() => { setTimeout(() => { ${js} }, 0); return 'ok'; })()`);
    await sleep(1500);
    const where = await ev('location.href');
    log(`[${k}] 목적지 연결 ${conns - c0} · 머리 ${heads.length - h0} · 창 ${where} · page ${await targets()}`, heads.slice(h0));
    if (!String(where).startsWith('http://tauri.localhost/')) {
      await ev(`location.href = 'http://tauri.localhost/index.html'`);
      await sleep(1500);
    }
  }
  await waitFor(async () => (await ev('window.__probe')) === 1, 20000, '화면 스크립트(끝)');
  log('IPC ping(끝)', await ev(`window.__TAURI_INTERNALS__.invoke('ping').catch((e) => '거부: ' + e)`));
  log('앱 stderr', stderr.trim().split(/\r?\n/));
} finally {
  try { ws?.close(); } catch {}
  kill(false);
  await sleep(3000);
  kill(true);
  await waitFor(async () => (await connectResult('127.0.0.1', G)) !== 'connected', 30000, '디버깅 포트 닫힘');
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  dest.close();
}
console.log('정리 확인: 앱 종료·디버깅 포트 닫힘·임시 웹뷰 폴더 지움');
