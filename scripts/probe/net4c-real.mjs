// [NET-4c] E778 실제 클라이언트 실측(O31): 디버그 앱 + 디버그 수집기로 collector_state 글자가 바뀌는 차례를 출력한다.
// 실행: node scripts/probe/net4c-real.mjs
// 흐름: 앱 시작(수집기 없음) → 3초 뒤 수집기 띄움 → 연결됨 → 3초 뒤 수집기 끝냄 → 상태 바뀜 → 수집기 다시 띄움 → 연결됨 → 끝
// 시험 주소는 192.0.2.x만. 만드는 것은 임시 폴더뿐이고 끝에 지운다.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (s) => console.log(`[${String(Date.now() - t0).padStart(6)}ms] ${s}`);

const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'],
  { cwd: ROOT, env: { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const exe = {};
for (const line of (r.stdout ?? '').split('\n')) {
  if (!line.startsWith('{')) continue;
  try { const m = JSON.parse(line); if (m.reason === 'compiler-artifact' && m.target?.kind?.includes('bin') && m.executable) exe[m.target.name] = m.executable; } catch {}
}
if (r.status !== 0 || !exe.sumun || !exe['sumun-collector']) { console.log(`빌드 실패: ${r.status}`); process.exit(1); }
log(`빌드: ${path.relative(ROOT, exe.sumun)}, ${path.relative(ROOT, exe['sumun-collector'])}`);

const port = 20000 + Math.floor(Math.random() * 10000);
const D = port + 10000;
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4c-real-'));
const pipe = `\\\\.\\pipe\\sumun-net4c-real-${process.pid}`;
const sp = path.join(dir, 'sysproxy.json');
writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: dir, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), SUMUN_TEST_SYSPROXY: sp, SUMUN_TEST_COLLECTOR_PIPE: pipe };
const app = spawn(exe.sumun, [`--port=${port}`], { env, stdio: 'ignore' });
log(`앱 시작 pid ${app.pid}, 프록시 ${port}, 시험 이름 ${pipe}`);

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const events = [
  { provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: '5000', ImageName: '\\Device\\HarddiskVolume9\\Test\\curl.exe' } },
  ...['192.0.2.10', '192.0.2.11'].map((a) => ({ provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4, data: { PID: '5000', size: '0', daddr: ip4(a), saddr: ip4('192.0.2.200'), dport: be16(443), sport: be16(50000) } })),
];
const file = path.join(dir, 'events.jsonl');
writeFileSync(file, events.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8');
const startCollector = () => { const c = spawn(exe['sumun-collector'], [`--replay=${file}`, `--pipe=${pipe}`], { stdio: 'ignore' }); log(`수집기 시작 pid ${c.pid}`); return c; };
const kill = (pid) => spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });

let ws;
let col;
try {
  let target;
  for (let i = 0; i < 300 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).find((t) => t.type === 'page' && t.url.startsWith('http://tauri.localhost/') && !t.url.includes('widget')); } catch {}
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('main 창을 찾지 못함');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); pending.get(j.id)?.(j); pending.delete(j.id); };
  const ev = (expression) => new Promise((r) => { const id = ++seq; pending.set(id, (j) => r(j.result?.result?.value ?? `예외 ${JSON.stringify(j.result?.exceptionDetails?.text ?? '')}`)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
  for (let i = 0; i < 100 && (await ev('typeof window.__TAURI_INTERNALS__?.invoke')) !== 'function'; i++) await sleep(100);
  log('main 창 붙음');
  let last = '';
  const watch = async (ms, until) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = await ev("window.__TAURI_INTERNALS__.invoke('collector_state')");
      if (s !== last) { log(`collector_state = "${s}"`); last = s; }
      if (until?.(s)) return s;
      await sleep(100);
    }
    return last;
  };
  await watch(3000);
  col = startCollector();
  await watch(30000, (s) => s.startsWith('연결됨') && /연결 2 /.test(s));
  await watch(3000);
  kill(col.pid);
  log('수집기 끝냄');
  await watch(10000, (s) => !s.startsWith('연결됨'));
  await watch(2000);
  col = startCollector();
  await watch(30000, (s) => s.startsWith('연결됨'));
  log('끝');
} catch (e) {
  log(`오류: ${e?.message}`);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  if (col) kill(col.pid);
  kill(app.pid);
  await sleep(2000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  const left = spawnSync('tasklist.exe', ['/FI', `PID eq ${app.pid}`, '/NH'], { encoding: 'utf8' }).stdout ?? '';
  log(`앱 프로세스 남음: ${/sumun/i.test(left) ? '있음' : '없음'}`);
}
