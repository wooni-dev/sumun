// [NET-4c] 회귀(제품 코드는 NET-4b에 있음 — 구현 전에도 통과해야 정상, red 대상 아님 O9): 실제 디버그 앱으로 수집기 연결 흐름과 바이너리 글자.
// 사례 docs/ai/net4b-cases.md B1·B2·B4·B5(글자)·B6·B7·B8·B9·B15·B21·B29·B30, net4-cases A1 ⓐ·A14·A16·A17·A18·A19, net-cases N13·N36.
// 기대 바꾼 것(progress.md [NET-4c] 계획 — O93): B15는 main 화면이 뜬 뒤부터·10초, B5는 글자만·ShellExecuteW 기준선 1 이하.
// 방식은 NET-T와 같다: 디버그 앱을 원격 디버깅 포트·임시 LOCALAPPDATA로 직접 띄우고 CDP로 main·위젯 창에서 Tauri invoke를 부른다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, curl, sleep, connectResult } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const RELEASE_PIPE = '\\\\.\\pipe\\sumun-collector';

// 이번 실행의 cargo 출력에 나온 실행 파일만 쓴다(R30). 프로필마다 한 번
const built = {};
function buildBins(release) {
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
const appExe = () => buildBins(false).sumun;
const collectorExe = () => {
  const e = buildBins(false)['sumun-collector'];
  assert.ok(e, '디버그 수집기 실행 파일');
  return e;
};

// CDP 대상 하나에 붙어 식을 계산한다(예외면 '예외: …', 10초 뒤 '시간 초과')
async function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const ev = (expression) => new Promise((r) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); r('시간 초과'); }, 10000);
    pending.set(id, (j) => { clearTimeout(t); r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? j.result.exceptionDetails.text ?? ''}` : j.result?.result?.value); });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  return { ev, close: () => { try { ws.close(); } catch {} } };
}

const pipeName = () => `\\\\.\\pipe\\sumun-net4c-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

// 디버그 앱을 직접 켠다: 원격 디버깅 포트, 임시 데이터 폴더, 시스템 프록시 흉내(자동 감지만), 수집기 시험 이름(없으면 환경 변수 없음)
async function launch(exe, { pipe } = {}) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4c-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: dir, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv') };
  const sp = path.join(dir, 'sysproxy.json');
  writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
  env.SUMUN_TEST_SYSPROXY = sp;
  for (const k of Object.keys(env)) if (k.toUpperCase() === 'SUMUN_TEST_COLLECTOR_PIPE') delete env[k];
  if (pipe !== undefined) env.SUMUN_TEST_COLLECTOR_PIPE = pipe;
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const attached = [];
  return {
    port, dir,
    async page(kind, ms = 30000) {
      const t = await waitFor(async () => (await pages()).find((p) => (kind === 'widget' ? p.url.includes('/widget.html') : p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html'))), ms, `${kind} 창(page 대상)`);
      const a = await attach(t);
      attached.push(a);
      // Tauri invoke가 준비될 때까지
      await waitFor(async () => (await a.ev('typeof window.__TAURI_INTERNALS__?.invoke')) === 'function', 10000, `${kind} 창 invoke 준비`);
      return a;
    },
    async close() {
      for (const a of attached) a.close();
      kill(false);
      await sleep(3000);
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

// 창에서 명령을 부른다. 거절이면 '예외: …'
const invoke = (w, cmd, args) => w.ev(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}${args ? `, ${JSON.stringify(args)}` : ''})`);
const cs = async (m) => String((await invoke(m, 'collector_state')) ?? '');
const connsOf = (s) => { const r = /연결 (\d+)/.exec(s.replace(/^연결됨/, '')); return r ? Number(r[1]) : -1; };

// 기록 재생 수집기
function replay(exe, pipe, events) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4c-replay-'));
  const file = path.join(dir, 'events.jsonl');
  writeFileSync(file, events.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8');
  const child = spawn(exe, [`--replay=${file}`, `--pipe=${pipe}`], { stdio: 'ignore' });
  return {
    add: (more) => appendFileSync(file, more.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8'),
    async close(keepFile = false) {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await sleep(1000);
      if (!keepFile) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

// ETW 칸 꼴(NET-T와 같음). 시험 주소는 192.0.2.x만
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const proc = (pid, image) => ({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: String(pid), ImageName: image } });
const tcp = (pid, addr, port) => ({ provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4,
  data: { PID: String(pid), size: '0', daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const IMG = (name) => `\\Device\\HarddiskVolume9\\Test\\${name}`;

async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(`dest:${req.url}`)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

const pipeListed = (name) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `[IO.Directory]::GetFiles('\\\\.\\pipe\\') | Where-Object { $_ -ieq '${name}' } | Measure-Object | ForEach-Object Count`], { encoding: 'utf8' });
  return Number((r.stdout ?? '').trim());
};
const serviceMissing = () => /1060/.test(spawnSync('sc.exe', ['query', 'sumun-collector'], { encoding: 'utf8' }).stdout ?? '');

test('c1 B15·B8·B2: 시험 환경 변수 없는 디버그 앱 — 화면 뒤 "연결됨"·빈 글자 0, 10초 안 "수집기 없음", HTTP 기록 그대로', async () => {
  const exe = appExe();
  const d = await dest();
  const app = await launch(exe);
  try {
    const m = await app.page('main');
    const seen = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 10000) {
      const s = await cs(m);
      seen.push(s);
      if (s.startsWith('수집기 없음 ·')) break;
      await sleep(100);
    }
    assert.ok(seen.at(-1).startsWith('수집기 없음 ·'), `10초 안 수집기 없음: ${seen.slice(-3).join(' | ')}`);
    assert.equal(seen.some((s) => s.startsWith('연결됨')), false, `연결됨이 한 번도 안 나옴: ${[...new Set(seen)].join(' | ')}`);
    assert.equal(seen.some((s) => s.trim() === '' || s.startsWith('예외')), false, `빈 글자·예외 0: ${[...new Set(seen)].join(' | ')}`);
    assert.ok(seen.every((s) => /^(수집기 확인 중|수집기 없음) · 연결 0 · 놓친 0 · 버린 0$/.test(s)), `시작 문구 또는 수집기 없음만: ${[...new Set(seen)].join(' | ')}`);
    const r = await curl(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/net4c-c1`]);
    assert.equal(r.code, '200', 'HTTP 중계');
    await waitFor(async () => { const f = await invoke(m, 'flows_since', { after: 0 }); return Array.isArray(f) && f.some((x) => JSON.stringify(x).includes('/net4c-c1')); }, 5000, 'HTTP 기록 1줄');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('c2 B1·A1 ⓐ·A14: 릴리스 이름을 일반 프로그램이 먼저 쥐면 "수집기 확인 실패"·연결 0·가짜 글자 0, 가짜가 놓으면 "수집기 없음"', async (t) => {
  if (!serviceMissing()) { t.skip('건너뜀: 이 PC에 sumun-collector 서비스가 있음(진짜 이름을 건드리지 않음)'); return; }
  assert.equal(pipeListed(RELEASE_PIPE), 0, '전제: 릴리스 이름 파이프가 미리 없음');
  const exe = appExe();
  const MARK = `FAKE-MARK-${Math.random().toString(36).slice(2, 8)}`;
  const hello = '{"sumun_collector":1}\n';
  const line = JSON.stringify({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: '5000', ImageName: IMG(`${MARK}.exe`) } }) + '\n';
  let accepted = 0;
  let readBytes = 0;
  const socks = new Set();
  const fake = net.createServer((s) => { accepted++; socks.add(s); s.on('error', () => {}); s.on('data', (b) => { readBytes += b.length; }); s.on('close', () => socks.delete(s)); s.write(hello + line.repeat(5)); });
  await new Promise((r, j) => { fake.once('error', j); fake.listen(RELEASE_PIPE, r); });
  const app = await launch(exe);
  let closed = false;
  try {
    assert.equal(pipeListed(RELEASE_PIPE), 1, '긍정 전제(B31): 시험 도중 릴리스 이름이 목록에 있음');
    const m = await app.page('main');
    const s = await waitFor(async () => { const v = await cs(m); return v.startsWith('수집기 확인 실패') ? v : null; }, 10000, '수집기 확인 실패');
    assert.equal(connsOf(s), 0, `가짜 줄 0: ${s}`);
    assert.equal(s.includes(MARK) || s.includes('sumun_collector'), false, `가짜 글자 안 비춤: ${s}`);
    assert.ok(accepted >= 1, `긍정 전제: 가짜가 앱 연결을 받음(${accepted})`);
    await sleep(1500);
    assert.equal(readBytes, 0, '가짜가 앱에게서 읽은 바이트 0');
    for (const k of socks) k.destroy();
    await new Promise((r) => fake.close(r));
    closed = true;
    await waitFor(async () => (await cs(m)).startsWith('수집기 없음 ·'), 30000, '가짜가 놓은 뒤 수집기 없음');
    assert.equal(connsOf(await cs(m)), 0, '가짜 줄은 끝까지 0');
  } finally {
    if (!closed) { for (const k of socks) k.destroy(); fake.close(); }
    await app.close();
    assert.equal(pipeListed(RELEASE_PIPE), 0, '시험 뒤 릴리스 이름이 남지 않음(B31)');
  }
});

test('c3 B2·B4·A16: 시험 이름 + 디버그 수집기 → "연결됨"·연결 ≥1, 수집기 끝냄 → 10초 안 연결됨 아님·줄 그대로, 다시 띄움 → 30초 안 연결됨', async () => {
  const exe = appExe();
  const pipe = pipeName();
  const events = [proc(5000, IMG('curl.exe')), tcp(5000, '192.0.2.10', 80), tcp(5000, '192.0.2.11', 443)];
  let col = replay(collectorExe(), pipe, events);
  const app = await launch(exe, { pipe });
  try {
    const m = await app.page('main');
    const on = await waitFor(async () => { const v = await cs(m); return v.startsWith('연결됨 ·') && connsOf(v) >= 2 ? v : null; }, 30000, '연결됨·연결 2');
    const n = connsOf(on);
    await col.close();
    const off = await waitFor(async () => { const v = await cs(m); return v && !v.startsWith('연결됨') ? v : null; }, 10000, '수집기 끝낸 뒤 연결됨 아님');
    assert.match(off, /^(수집기 없음|수집기 바쁨|수집기 확인 실패) · /, `고정 문구: ${off}`);
    assert.equal(connsOf(off), n, `받은 줄 그대로: ${off}`);
    col = replay(collectorExe(), pipe, events);
    await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '다시 띄운 수집기에 연결됨');
  } finally {
    try { await col.close(); } finally { await app.close(); }
  }
});

test('c4 B21: 연결됨에서 기록 멈춤 → 새 연결 줄 0, 재개 → 늘어남', async () => {
  const exe = appExe();
  const pipe = pipeName();
  const col = replay(collectorExe(), pipe, [proc(6000, IMG('a.exe')), tcp(6000, '192.0.2.20', 80)]);
  const app = await launch(exe, { pipe });
  try {
    const m = await app.page('main');
    await waitFor(async () => { const v = await cs(m); return v.startsWith('연결됨 ·') && connsOf(v) === 1; }, 30000, '연결됨·연결 1');
    assert.equal(await invoke(m, 'set_paused', { paused: true }), true, '기록 멈춤');
    col.add([tcp(6000, '192.0.2.21', 80), tcp(6000, '192.0.2.22', 80)]);
    await sleep(3000);
    assert.equal(connsOf(await cs(m)), 1, `멈춘 동안 새 줄 0: ${await cs(m)}`);
    assert.equal(await invoke(m, 'set_paused', { paused: false }), false, '재개');
    col.add([tcp(6000, '192.0.2.23', 80)]);
    await waitFor(async () => connsOf(await cs(m)) === 2, 10000, '재개 뒤 새 줄(긍정 전제)');
  } finally {
    try { await col.close(); } finally { await app.close(); }
  }
});

test('c5 B7·A19: 디버그 거부 값(릴리스 이름 대문자·SMB 루프백) → 10초 안 "수집기 확인 실패", 값 글자 0', async () => {
  const exe = appExe();
  for (const value of ['\\\\.\\pipe\\SUMUN-COLLECTOR', '\\\\127.0.0.1\\pipe\\sumun-x']) {
    const app = await launch(exe, { pipe: value });
    try {
      const m = await app.page('main');
      const s = await waitFor(async () => { const v = await cs(m); return v.startsWith('수집기 확인 실패 ·') ? v : null; }, 10000, `${value} → 수집기 확인 실패`);
      for (const bit of ['SUMUN-COLLECTOR', '127.0.0.1', 'pipe', '\\']) assert.equal(s.includes(bit), false, `값 글자 ${bit} 0: ${s}`);
    } finally {
      await app.close();
    }
  }
});

test('c6 B9: 위젯 창은 collector_state를 부를 수 없음(flow_detail 거절과 같은 방식), main은 부를 수 있음', async () => {
  const exe = appExe();
  const app = await launch(exe, { pipe: pipeName() });
  try {
    const m = await app.page('main');
    assert.match(await cs(m), /^(수집기 확인 중|수집기 없음|수집기 바쁨|수집기 확인 실패) · 연결 \d+/, '긍정 전제: main은 글자를 받음');
    const w = await app.page('widget');
    const det = String(await invoke(w, 'flow_detail', { id: 1 }));
    assert.ok(det.startsWith('예외'), `긍정 전제: 위젯의 flow_detail 거절이 관찰됨: ${det}`);
    const got = String(await invoke(w, 'collector_state'));
    assert.ok(got.startsWith('예외'), `위젯의 collector_state 거절: ${got}`);
    assert.equal(/수집기|연결 \d/.test(got), false, `거절 글자에 상태 없음: ${got}`);
  } finally {
    await app.close();
  }
});

test('c7 B5·B6·B29·B30·A17·A18: 릴리스 sumun.exe에 시험 글자·서비스 켜기 함수 없음, 디버그엔 시험 이름 글자 있음', () => {
  const dbg = readFileSync(appExe());
  const rel = readFileSync(buildBins(true).sumun);
  const n = (buf, s) => { let c = 0; for (let i = buf.indexOf(s); i >= 0; i = buf.indexOf(s, i + 1)) c++; return c; };
  assert.ok(n(dbg, 'SUMUN_TEST_COLLECTOR_PIPE') >= 1, '긍정 전제: 디버그 sumun.exe에 시험 이름 글자');
  assert.equal(n(rel, 'SUMUN_TEST_'), 0, '릴리스에 SUMUN_TEST_ 글자 0');
  for (const s of ['StartServiceW', 'CreateServiceW', 'ChangeServiceConfig']) assert.equal(n(rel, s), 0, `릴리스에 ${s} 0`);
  assert.ok(n(rel, 'ShellExecuteW') <= 1, `ShellExecuteW는 기준선 1 이하(L4): ${n(rel, 'ShellExecuteW')}`);
  assert.ok(n(rel, 'QueryServiceStatusEx') >= 1, '긍정 전제: 판정용 서비스 상태 함수 글자 ≥1');
});
