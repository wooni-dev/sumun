// [NET-4d] 앱 부하·시간·경로 시험 도우미(net4d-*-regression.test.ts가 함께 쓴다). 방식은 NET-4c와 같다:
// 디버그 앱을 원격 디버깅 포트·임시 LOCALAPPDATA로 직접 띄우고 CDP로 main 창에서 Tauri invoke를 부른다.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, createWriteStream, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, sleep, connectResult } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
export const RELEASE_PIPE = '\\\\.\\pipe\\sumun-collector';

// 이번 실행의 cargo 출력에 나온 실행 파일만 쓴다(R30). 프로필마다 한 번
const built = {};
export function buildBins(release) {
  const key = release ? 'release' : 'debug';
  if (!built[key]) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const args = ['build', ...(release ? ['--release', '--bin', 'sumun'] : []), '--message-format=json-render-diagnostics'];
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), args, { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const exe = {};
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.kind?.includes('bin') && m.executable) exe[m.target.name] = m.executable;
    }
    built[key] = { status: r.status, exe, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  const b = built[key];
  assert.ok(b.status === 0 && b.exe.sumun, `${key} 빌드 성공(이번 실행에서 sumun) — ${b.detail}`);
  return b.exe;
}
export const appExe = () => buildBins(false).sumun;
export const releaseExe = () => buildBins(true).sumun;
export const collectorExe = () => {
  const e = buildBins(false)['sumun-collector'];
  assert.ok(e, '디버그 수집기 실행 파일');
  return e;
};

// CDP 대상 하나에 붙어 식을 계산한다(예외면 '예외: …', ms 뒤 '시간 초과')
async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const ev = (expression, ms = 10000) => new Promise((r) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); r('시간 초과'); }, ms);
    pending.set(id, (j) => { clearTimeout(t); r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? j.result.exceptionDetails.text ?? ''}` : j.result?.result?.value); });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  return { ev, close: () => { try { ws.close(); } catch {} } };
}

export const pipeName = (tag = 'x') => `\\\\.\\pipe\\sumun-net4d-${tag}-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

// 앱을 직접 켠다. debug: 원격 디버깅 포트(릴리스는 debug:false — 켜면 시작 거부)
// opts: pipe(시험 이름, undefined면 환경 변수 없음), port(정하지 않으면 빈 포트), env(더할 환경 변수), args(더할 인자), cwd, debug(기본 true), dir(LOCALAPPDATA로 쓸 폴더)
export async function launch(exe, opts = {}) {
  const debug = opts.debug !== false;
  const port = opts.port ?? await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = opts.dir ?? mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-'));
  const env = { ...process.env, LOCALAPPDATA: dir, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv') };
  for (const k of Object.keys(env)) if (k.toUpperCase() === 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS' || k.toUpperCase() === 'SUMUN_TEST_COLLECTOR_PIPE') delete env[k];
  if (debug) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${D}`;
  const sp = path.join(dir, 'sysproxy.json');
  writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
  env.SUMUN_TEST_SYSPROXY = sp;
  if (opts.pipe !== undefined) env.SUMUN_TEST_COLLECTOR_PIPE = opts.pipe;
  Object.assign(env, opts.env ?? {});
  const t0 = Date.now();
  const child = spawn(exe, [`--port=${port}`, ...(opts.args ?? [])], { env, stdio: 'ignore', cwd: opts.cwd ?? ROOT });
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const attached = [];
  return {
    port, dir, pid: child.pid, t0,
    exited: () => exited,
    pages,
    async page(kind = 'main', ms = 30000) {
      const t = await waitFor(async () => (await pages()).find((p) => (kind === 'widget' ? p.url.includes('/widget.html') : p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html'))), ms, `${kind} 창(page 대상)`);
      const a = await attach(t);
      attached.push(a);
      await waitFor(async () => (await a.ev('typeof window.__TAURI_INTERNALS__?.invoke')) === 'function', 10000, `${kind} 창 invoke 준비`);
      return a;
    },
    // portWait: false = 프록시 포트를 이 프로세스가 잡지 않았음(같은 포트 두 번째 실행 — 첫 실행이 아직 쥠)
    async close({ keepDir = false, portWait = true, force = false } = {}) {
      for (const a of attached) a.close();
      if (!force) { kill(false); await sleep(3000); }
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (!portWait || (await connectResult('127.0.0.1', port)) !== 'connected'), 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      if (!keepDir && !opts.dir) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

// 창에서 명령을 부른다. 거절이면 '예외: …'
export const invoke = (w, cmd, args) => w.ev(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}${args ? `, ${JSON.stringify(args)}` : ''})`);
export const cs = async (m) => String((await invoke(m, 'collector_state')) ?? '');
export const connsOf = (s) => { const r = /연결 (\d+)/.exec(s.replace(/^연결됨/, '')); return r ? Number(r[1]) : -1; };
export const lostOf = (s) => { const r = /놓친 (\d+)/.exec(s); return r ? Number(r[1]) : -1; };

// 기록 재생 수집기. events는 배열 또는 (write) => void(큰 파일을 줄마다 쓰는 함수)
export async function replay(exe, pipe, events, { cwd } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-replay-'));
  const file = path.join(dir, 'events.jsonl');
  if (typeof events === 'function') {
    const out = createWriteStream(file, 'utf8');
    events((e) => out.write(JSON.stringify(e) + '\n'));
    await new Promise((r) => out.end(r));
  } else {
    writeFileSync(file, events.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8');
  }
  const child = spawn(exe, [`--replay=${file}`, `--pipe=${pipe}`], { stdio: 'ignore', cwd: cwd ?? ROOT });
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  return {
    pid: child.pid,
    exited: () => exited,
    add: (more) => appendFileSync(file, more.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8'),
    async close() {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

// ETW 칸 꼴(NET-T와 같음). 시험 주소는 192.0.2.x만
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
export const proc = (pid, image) => ({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: String(pid), ImageName: image } });
export const procEnd = (pid, image) => ({ provider: 'Microsoft-Windows-Kernel-Process', id: 2, header_pid: 4, data: { ProcessID: String(pid), ImageName: image } });
export const tcp = (pid, addr, port, sport = 50000 + (pid % 1000), size = 0) => ({ provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(sport) } });
export const IMG = (name) => `\\Device\\HarddiskVolume9\\Test\\${name}`;
// i번째 서로 다른 연결(192.0.2.x 주소 × 원본 포트로 나눔)
export const nthConn = (pid, i) => tcp(pid, `192.0.2.${1 + (i % 200)}`, 80, 20000 + Math.floor(i / 200));

// 목적지 서버
export async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(`dest:${req.url}`)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

// 프록시를 거친 평문 GET 한 번의 지연(ms). 실패면 Infinity
export function proxyGet(proxyPort, destPort, p) {
  return new Promise((res) => {
    const t0 = performance.now();
    const req = http.get({ host: '127.0.0.1', port: proxyPort, path: `http://127.0.0.1:${destPort}${p}`, agent: false, timeout: 15000 }, (r) => {
      r.resume();
      r.on('end', () => res(r.statusCode === 200 ? performance.now() - t0 : Infinity));
    });
    req.on('timeout', () => { req.destroy(); res(Infinity); });
    req.on('error', () => res(Infinity));
  });
}

export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

// 창 안에서 ms 동안 everyMs마다 세 명령을 불러 지연(ms)을 모은다. 응답 글자도 마지막 것만 돌려준다
export async function sampleCommands(m, ms, everyMs = 200) {
  const r = await m.ev(`(async () => {
    const inv = window.__TAURI_INTERNALS__.invoke;
    const out = { proxy: [], flows: [], col: [], last: '' };
    const end = performance.now() + ${ms};
    while (performance.now() < end) {
      const s = performance.now();
      let t = performance.now(); await inv('proxy_state'); out.proxy.push(performance.now() - t);
      t = performance.now(); await inv('flows_since', { after: 0 }); out.flows.push(performance.now() - t);
      t = performance.now(); out.last = await inv('collector_state'); out.col.push(performance.now() - t);
      const w = ${everyMs} - (performance.now() - s);
      if (w > 0) await new Promise((r) => setTimeout(r, w));
    }
    return out;
  })()`, ms + 30000);
  assert.ok(r && typeof r === 'object', `창 안 표본 실패: ${r}`);
  return r;
}

// 같은 시간에 프록시 GET n번(간격 gapMs)
export async function sampleGets(proxyPort, destPort, n, gapMs, tag) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(await proxyGet(proxyPort, destPort, `/${tag}-${i}`));
    await sleep(gapMs);
  }
  return out;
}

// 프로세스 작업 집합(MB). 없으면 NaN
export function workingSetMB(pid) {
  const r = spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
  const m = /"([\d,.]+) K"/.exec(r.stdout ?? '');
  return m ? Number(m[1].replace(/[,.]/g, '')) / 1024 : NaN;
}

export const pipeListed = (name) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `[IO.Directory]::GetFiles('\\\\.\\pipe\\') | Where-Object { $_ -ieq '${name}' } | Measure-Object | ForEach-Object Count`], { encoding: 'utf8' });
  return Number((r.stdout ?? '').trim());
};
export const serviceMissing = () => /1060/.test(spawnSync('sc.exe', ['query', 'sumun-collector'], { encoding: 'utf8' }).stdout ?? '');

// 받은 연결을 세는 가짜 서버(Node — 다른 실행 파일이라 디버그 판정에서 거부된다). hello면 판 줄과 표식 줄을 보내고, close면 받자마자 끊는다
export async function countingFake(name, { hello = false, closeAtOnce = false } = {}) {
  let accepted = 0;
  const socks = new Set();
  const server = net.createServer((s) => {
    accepted++;
    s.on('error', () => {});
    if (closeAtOnce) { s.destroy(); return; }
    socks.add(s);
    s.on('close', () => socks.delete(s));
    if (hello) s.write('{"sumun_collector":1}\n');
  });
  await new Promise((r, j) => { server.once('error', j); server.listen(name, r); });
  return {
    accepted: () => accepted,
    close: () => new Promise((r) => { for (const k of socks) k.destroy(); server.close(() => r()); }),
  };
}

// 바쁜 가짜(231): 인스턴스 1개짜리 .NET 파이프 서버를 시험 클라이언트가 채워 둔다
export async function busyFake(name) {
  const short = name.replace(/^\\\\\.\\pipe\\/, '');
  const ps = spawn('powershell.exe', ['-NoProfile', '-Command',
    `$s = New-Object System.IO.Pipes.NamedPipeServerStream('${short}', [System.IO.Pipes.PipeDirection]::InOut, 1); $s.WaitForConnection(); [Console]::Out.WriteLine('filled'); Start-Sleep -Seconds 3600`], { stdio: ['ignore', 'pipe', 'ignore'] });
  let filled = false;
  ps.stdout.on('data', (b) => { if (String(b).includes('filled')) filled = true; });
  let filler;
  await waitFor(async () => {
    filler = await new Promise((r) => { const c = net.connect(name); c.once('connect', () => r(c)); c.once('error', () => r(null)); });
    return filler;
  }, 15000, '바쁜 가짜 파이프 생김');
  filler.on('error', () => {});
  await waitFor(async () => filled, 10000, '바쁜 가짜의 인스턴스가 채워짐');
  // 긍정 전제: 다른 클라이언트의 열기가 바쁨(231)으로 실패함 — Node는 바쁨이면 ERR이 아닌 대기를 할 수 있어 PowerShell로 직접 연다
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', '${short}', [System.IO.Pipes.PipeDirection]::In); try { $c.Connect(500); 'opened' } catch { $_.Exception.GetType().Name }`], { encoding: 'utf8' });
  return {
    probe: (probe.stdout ?? '').trim(),
    close: async () => { filler.destroy(); spawnSync('taskkill.exe', ['/PID', String(ps.pid), '/T', '/F'], { stdio: 'ignore' }); await sleep(500); },
  };
}
