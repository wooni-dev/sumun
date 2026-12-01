// [NET-4d] 실측: d3(B19) 실패 진단 — 20만 줄 폭주 동안 collector_state 글자가 어떻게 바뀌는지 0.1초마다 적는다.
// 가설 [추측]: 수집기 대기열(앱마다 4MiB — HubLimits.max_queue)이 넘치면 그 앱 연결을 닫고(q.closed) 버린 줄은 놓친 수에 들지 않아,
// 앱은 "연결됨 → 수집기 없음 → 연결됨"을 거치며 끝 표식을 잃는다.
// 실행: node scripts/probe/net4d-flood.mjs [덩이 수(기본 20)] [덩이 사이 ms(기본 0)]
// 커밋된 도우미(test/core/_app.mjs)만 쓴다 — 나머지는 이 파일 안에(NET-4c 시험과 같은 방식)
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, sleep, connectResult } from '../../test/core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const chunks = Number(process.argv[2] ?? 20);
const gap = Number(process.argv[3] ?? 0);

const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'], {
  cwd: ROOT, env: { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
});
const exe = {};
for (const line of (r.stdout ?? '').split('\n')) {
  if (!line.startsWith('{')) continue;
  try { const m = JSON.parse(line); if (m.reason === 'compiler-artifact' && m.target?.kind?.includes('bin') && m.executable) exe[m.target.name] = m.executable; } catch {}
}
if (r.status !== 0 || !exe.sumun || !exe['sumun-collector']) throw new Error(`빌드 실패: ${r.status}`);

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const IMG = (n) => `\\Device\\HarddiskVolume9\\Test\\${n}`;
const proc = (pid, image, id = 1) => ({ provider: 'Microsoft-Windows-Kernel-Process', id, header_pid: 4, data: { ProcessID: String(pid), ImageName: image } });
const tcp = (pid, addr, port, sport, size = 0) => ({ provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(sport) } });
const lines = (a) => a.map((e) => JSON.stringify(e) + '\n').join('');

const name = `\\\\.\\pipe\\sumun-net4d-probe-${process.pid}`;
const rdir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-probe-'));
const file = path.join(rdir, 'events.jsonl');
writeFileSync(file, lines([proc(8000, IMG('base.exe')), ...[1, 2, 3, 4, 5].map((k) => tcp(8000, `192.0.2.${40 + k}`, 80, 50000))]), 'utf8');
const col = spawn(exe['sumun-collector'], [`--replay=${file}`, `--pipe=${name}`], { stdio: 'ignore' });

const port = await freePort();
const D = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-probe-app-'));
const sp = path.join(dir, 'sysproxy.json');
writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: dir, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), SUMUN_TEST_SYSPROXY: sp, SUMUN_TEST_COLLECTOR_PIPE: name };
const app = spawn(exe.sumun, [`--port=${port}`], { env, stdio: 'ignore' });

const log = [];
let watching = true;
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
  await waitFor(async () => (await cs()).startsWith('연결됨 · 연결 5'), 30000, '연결됨·연결 5');
  const t0 = Date.now();
  let last = '';
  const watch = (async () => {
    while (watching) {
      const v = await cs();
      if (v !== last) { log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${v}`); last = v; }
      await sleep(100);
    }
  })();
  let n = 0;
  for (let k = 0; k < chunks; k++) {
    const out = [];
    for (let i = 0; i < 5000; i++, n++) out.push(proc(200000 + n, IMG(`p${n}.exe`), i % 2 ? 2 : 1));
    for (let i = 0; i < 5000; i++) out.push(tcp(8000, `192.0.2.${41 + (i % 5)}`, 80, 50000, 100));
    appendFileSync(file, lines(out), 'utf8');
    if (gap) await sleep(gap);
  }
  appendFileSync(file, lines([tcp(8000, '192.0.2.99', 80, 50000)]), 'utf8');
  log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s (끝 표식 덧붙임 — 덩이 ${chunks}개, 사이 ${gap}ms)`);
  await sleep(30000);
  watching = false;
  await watch;
  console.log(log.join('\n'));
  console.log(`마지막: ${await cs()}`);
  ws.close();
} finally {
  watching = false;
  spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  spawnSync('taskkill.exe', ['/PID', String(col.pid), '/T', '/F'], { stdio: 'ignore' });
  await waitFor(async () => (await connectResult('127.0.0.1', port)) !== 'connected', 30000, '프록시 포트 닫힘');
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  rmSync(rdir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
