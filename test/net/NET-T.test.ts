// [NET-T] NET 큰 단위 테스트: PKG-T 흐름 행동(웹뷰 폴더·평문 POST·CONNECT·위젯 멈춤·재개·경고 없음)을 같은 실행에서 다시 한 뒤(O42),
// 프록시를 거치지 않는 연결(전체 연결 줄)·가짜 수집기 거부·수집기 없음·숨은 문자 표시를 이어 붙인다.
// 사례: docs/ai/net-cases.md N1·N24·N30·N32·N33·N34·N36·N37, 결정 D1·D7·D8·D10·D12·D14. 대기 파일 P는 마지막 작은 단위 NET-6이 만든다.
// 계약(바꿀 땐 NET 보고서 결정 항목 — progress.md NET-T 계획):
//   수집기 `sumun-collector`(디버그 빌드만) `--replay=<파일> --pipe=<이름>`: 파일의 JSON 줄 {provider,id,header_pid,data}를
//     ETW 대신 붙은 앱에 보내고, 덧붙는 줄도 이어 보낸다. 칸 꼴은 ETW 그대로(IPv4 = 첫 바이트가 낮은 자리 숫자, 포트 = 바이트 뒤집힘).
//   앱(디버그 빌드만) 환경 변수 SUMUN_TEST_COLLECTOR_PIPE: 그 파이프의 서버 실행 파일이 앱 옆 sumun-collector.exe일 때만 믿음,
//     못 붙으면 다시 시도(30초 안).
//   main: [data-net-state] "연결됨"/"수집기 없음"/"수집기 확인 실패", 전체 연결 줄 [data-conn](data-prog·data-peer·data-sent·data-recv).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, curl, sleep, connectResult } from '../core/_app.mjs';

const P = 'ui/net.js';
const WAIT = { todo: !existsSync(path.join(ROOT, P)) && `대기: ${P}` };
const x = (port) => `http://127.0.0.1:${port}`;
const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');

// 이번 실행의 cargo 출력에 나온 sumun·sumun-collector 실행 파일만 쓴다(R30과 같은 방식). 한 번만 빌드한다
let built;
function buildAll() {
  if (!built) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const exe = {};
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.kind?.includes('bin') && m.executable) exe[m.target.name] = m.executable;
    }
    built = { status: r.status, exe, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  assert.ok(built.status === 0 && built.exe.sumun, `빌드 성공(이번 실행에서 sumun 실행 파일) — ${built.detail}`);
  return built.exe;
}
const appExe = () => buildAll().sumun;
function collectorExe() {
  const e = buildAll()['sumun-collector'];
  assert.ok(e, `수집기 실행 파일(sumun-collector) 빌드 — 이번 실행의 bin: ${Object.keys(buildAll()).join(', ')}`);
  return e;
}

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
    pending.set(id, (j) => { clearTimeout(t); r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? ''}` : j.result?.result?.value); });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  return { ev, close: () => { try { ws.close(); } catch {} } };
}

const pipeName = () => `\\\\.\\pipe\\sumun-net-t-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

// 디버그 앱을 직접 켠다: 원격 디버깅 포트 D, 임시 데이터 폴더, 시스템 프록시 흉내(자동 감지만), 수집기 파이프
async function launch(exe, { pipe, ownWebview = true } = {}) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net-t-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: dir };
  delete env.WEBVIEW2_USER_DATA_FOLDER;
  if (ownWebview) env.WEBVIEW2_USER_DATA_FOLDER = path.join(dir, 'wv');
  const sp = path.join(dir, 'sysproxy.json');
  writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
  env.SUMUN_TEST_SYSPROXY = sp;
  env.SUMUN_TEST_COLLECTOR_PIPE = pipe;
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const attached = [];
  return {
    port, D, dir,
    async page(kind, ms = 20000) {
      const t = await waitFor(async () => (await pages()).find((p) => (kind === 'widget' ? p.url.includes('/widget.html') : p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html'))), ms, `${kind} 창(page 대상)`);
      const a = await attach(t);
      attached.push(a);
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

// 기록 재생 수집기: 줄 파일을 만들고 수집기를 띄운다. add로 줄을 덧붙인다
function replay(exe, pipe, events) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net-t-replay-'));
  const file = path.join(dir, 'events.jsonl');
  writeFileSync(file, events.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8');
  const child = spawn(exe, [`--replay=${file}`, `--pipe=${pipe}`], { stdio: 'ignore' });
  return {
    add: (more) => appendFileSync(file, more.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8'),
    async close() {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

// ETW 칸 꼴(net0·net1 실측): IPv4는 첫 바이트가 낮은 자리, 포트는 바이트 뒤집힘. 시험 주소는 192.0.2.x만(N40)
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const proc = (pid, image) => ({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: String(pid), ImageName: image } });
const dns = (pid, name, results) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: results } });
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const conn = (pid, addr, port, sent, recv) => [tcp(12, pid, addr, port, 0), tcp(10, pid, addr, port, sent), tcp(11, pid, addr, port, recv)];
const IMG = (name) => `\\Device\\HarddiskVolume9\\Test\\${name}`;
// 오른쪽→왼쪽 뒤집기(U+202E). 소스에 실제 글자를 두지 않는다(APP-8 결정 11 — app8-source 검사)
const RLO = String.fromCharCode(0x202e);

// 목적지 http 서버
async function dest() {
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(`dest:${req.url}`)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

const rowsOf = (w, sel) => w.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent)`);
const mainRows = (m) => rowsOf(m, '[data-flow]');
const widgetRows = (w) => rowsOf(w, '[data-widget-flow]');
const count = async (w) => { const t = await w.ev('document.querySelector("[data-widget-count]")?.textContent ?? null'); const n = String(t ?? '').replace(/[^0-9]/g, ''); return n ? Number(n) : null; };
const state = (m) => m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? null');
const netState = async (m) => String((await m.ev('document.querySelector("[data-net-state]")?.textContent ?? null')) ?? '');
const conns = async (m) => {
  const r = await m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ text: e.textContent, prog: e.dataset.prog, peer: e.dataset.peer,
    sent: e.dataset.sent, recv: e.dataset.recv, tags: e.querySelectorAll('img,script,iframe,svg').length }))`);
  return Array.isArray(r) ? r : [];
};
const click = (w, sel) => w.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);

test('NET 흐름: PKG-T 행동을 다시 한 뒤, 프록시 밖 curl 연결이 전체 연결 줄(프로그램·이름·크기)로, 남의 DNS 이름은 안 붙고 루프백은 숨김, 위젯 멈춤이 전체 연결에도', WAIT, async () => {
  const exe = appExe();
  const d = await dest();
  const pipe = pipeName();
  const app = await launch(exe, { pipe, ownWebview: false });
  let col;
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main [data-proxy-state] 켜짐');
    assert.equal(existsSync(path.join(app.dir, 'sumun', 'webview')), true, `웹뷰 폴더가 ${path.join(app.dir, 'sumun', 'webview')}에 있음`);
    const w = await app.page('widget');
    // ① 평문 POST(쿼리 표식) → main 줄·위젯 줄(쿼리 숨김)
    const post = await curl(['-x', x(app.port), '-H', 'Cookie: sid=net-t', '--data-binary', 'hello-sumun', `http://127.0.0.1:${d.port}/submit?token=NETTMARK`]);
    assert.equal(post.code, '200', `평문 POST ${post.code}`);
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('POST') && t.includes('/submit?token=NETTMARK') && t.includes('200')), 5000, 'main 평문 줄(쿼리까지)');
    const wr = await waitFor(async () => { const r = await widgetRows(w); return r.some((t) => t.includes('POST') && t.includes(`127.0.0.1:${d.port}`)) ? r : null; }, 5000, '위젯 POST 줄');
    assert.equal(wr.join('\n').includes('NETTMARK'), false, '위젯에 쿼리 표식 없음');
    // ② CONNECT
    assert.equal((await curl(['-x', x(app.port), '-p', `http://127.0.0.1:${d.port}/through-tunnel`])).code, '200', 'CONNECT');
    await waitFor(async () => (await mainRows(m)).some((t) => t.startsWith('CONNECT') && t.includes(`127.0.0.1:${d.port}`)), 5000, 'main CONNECT 줄');
    // ③ 프록시 밖 연결(기록 재생): curl(5000)은 자기 DNS로 example.com, evil(6000)이 같은 주소를 evil.example로 답받음(N24·D12),
    //    other(7000)는 DNS 없이 같은 주소, curl의 루프백 연결(D10)
    col = replay(collectorExe(), pipe, [
      proc(5000, IMG('curl.exe')), dns(5000, 'example.com', '192.0.2.10;'), ...conn(5000, '192.0.2.10', 80, 86, 935),
      proc(6000, IMG('evil.exe')), dns(6000, 'evil.example', '192.0.2.10;'),
      proc(7000, IMG('other.exe')), ...conn(7000, '192.0.2.10', 443, 50, 60),
      ...conn(5000, '127.0.0.1', 8080, 99, 99),
    ]);
    await waitFor(async () => (await netState(m)).includes('연결됨'), 30000, 'main [data-net-state] 연결됨');
    const cur = await waitFor(async () => (await conns(m)).find((c) => c.prog === 'curl.exe' && c.peer === 'example.com:80' && c.sent === '86' && c.recv === '935'), 10000,
      'curl.exe → example.com:80 보냄 86·받음 935 줄');
    assert.equal(cur.text.includes('curl.exe') && cur.text.includes('example.com'), true, `줄 글자에 프로그램·이름: ${cur.text}`);
    const all = await conns(m);
    assert.equal(all.some((c) => c.text.includes('evil.example') || String(c.peer).includes('evil.example')), false, `남이 찾은 이름이 안 붙음(N24): ${JSON.stringify(all)}`);
    assert.ok(all.some((c) => c.prog === 'other.exe' && c.peer === '192.0.2.10:443'), `DNS 없는 연결은 주소로: ${JSON.stringify(all)}`);
    assert.equal(all.some((c) => String(c.peer).startsWith('127.0.0.1') || String(c.peer).startsWith('[::1]')), false, `루프백 숨김(D10): ${JSON.stringify(all)}`);
    assert.equal((await mainRows(m)).some((t) => t.includes('curl.exe') || t.includes('example.com')), false, 'HTTP 줄과 섞이지 않음(N34)');
    // ④ 위젯 멈춤 → HTTP·전체 연결 모두 그대로 → 재개 → 둘 다 다시 쌓임(D14·N37)
    const total = (await mainRows(m)).length;
    await waitFor(async () => (await count(w)) === total, 3000, `위젯 건수 ${total}`);
    assert.equal(await click(w, 'button[data-action="pause"]'), true, '위젯 멈춤 버튼');
    await waitFor(async () => String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '위젯 멈춤 → main 기록 멈춤');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/widget-paused`])).code, '200', '멈춘 동안 중계');
    col.add([proc(8000, IMG('paused.exe')), ...conn(8000, '192.0.2.20', 80, 1, 1)]);
    await sleep(2000);
    assert.equal((await mainRows(m)).length, total, '멈춘 동안 main 줄 그대로');
    assert.equal(await count(w), total, '멈춘 동안 위젯 건수 그대로');
    assert.equal((await conns(m)).some((c) => c.prog === 'paused.exe'), false, '멈춘 동안 전체 연결 줄도 그대로');
    assert.equal(await click(w, 'button[data-action="pause"]'), true);
    await waitFor(async () => !String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '위젯 재개 → main 재개');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/after-resume`])).code, '200');
    col.add([proc(8100, IMG('resumed.exe')), ...conn(8100, '192.0.2.21', 80, 2, 3)]);
    await waitFor(async () => (await count(w)) === total + 1 && (await mainRows(m)).length === total + 1, 3000, '재개 뒤 위젯 건수·main 줄 +1');
    await waitFor(async () => (await conns(m)).some((c) => c.prog === 'resumed.exe' && c.peer === '192.0.2.21:80'), 10000, '재개 뒤 전체 연결 줄(긍정 전제)');
    // 자동 감지만이면 시스템 프록시 경고 없음(PKG-T 행동)
    assert.equal(String(await state(m)).includes('시스템 프록시'), false, `자동 감지만이면 경고 없음: ${await state(m)}`);
  } finally {
    try { d.close(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
  }
});

test('NET 가짜 수집기: 일반 프로그램이 수집기 파이프 이름을 먼저 쥐면 가짜 줄 0·"수집기 확인 실패"(가짜 글자 안 비춤), HTTP는 그대로, 가짜가 놓고 진짜가 뜨면 30초 안에 붙음', WAIT, async () => {
  const exe = appExe();
  const d = await dest();
  const pipe = pipeName();
  const payload = JSON.stringify({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: '5000', ImageName: IMG('FAKE-MARK-1.exe') } }) + '\n';
  const fake = net.createServer((s) => { s.on('error', () => {}); s.write(payload.repeat(20)); });
  await new Promise((r, j) => { fake.once('error', j); fake.listen(pipe, r); });
  const app = await launch(exe, { pipe });
  let col;
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main 켜짐');
    const s = await waitFor(async () => { const t = await netState(m); return t.includes('수집기 확인 실패') ? t : null; }, 30000, 'main [data-net-state] 수집기 확인 실패(N1)');
    assert.equal(s.includes('FAKE-MARK-1'), false, `상태에 가짜 글자 안 비춤: ${s}`);
    assert.equal((await conns(m)).some((c) => c.text.includes('FAKE-MARK-1')), false, '가짜 줄 0');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/while-fake`])).code, '200', '가짜가 있어도 프록시 중계');
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('/while-fake')), 5000, 'HTTP 줄 그대로');
    // 가짜가 놓고 진짜(기록 재생)가 같은 이름으로 뜨면 다시 붙는다(N36 — 긍정 전제)
    await new Promise((r) => fake.close(r));
    col = replay(collectorExe(), pipe, [proc(5100, IMG('real.exe')), ...conn(5100, '192.0.2.30', 80, 5, 6)]);
    await waitFor(async () => (await netState(m)).includes('연결됨'), 30000, '진짜 수집기에 다시 붙음');
    await waitFor(async () => (await conns(m)).some((c) => c.prog === 'real.exe' && c.peer === '192.0.2.30:80'), 10000, '진짜 줄');
    assert.equal((await conns(m)).some((c) => c.text.includes('FAKE-MARK-1')), false, '붙은 뒤에도 가짜 줄 0');
  } finally {
    try { d.close(); fake.close(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
  }
});

test('NET 수집기 없음·표시: 수집기가 없으면 UAC 창 없이 "수집기 없음"·HTTP 정상, 수집기가 뜨면 붙고 숨은 문자·표식 이름은 글자로', WAIT, async () => {
  const exe = appExe();
  const d = await dest();
  const pipe = pipeName();
  const consent = () => /consent\.exe/i.test(spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq consent.exe', '/NH'], { encoding: 'utf8' }).stdout ?? '');
  const app = await launch(exe, { pipe });
  let col;
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main 켜짐');
    let uac = false;
    await waitFor(async () => { uac ||= consent(); return (await netState(m)).includes('수집기 없음'); }, 30000, 'main [data-net-state] 수집기 없음(N36)');
    for (let i = 0; i < 4; i++) { uac ||= consent(); await sleep(500); }
    assert.equal(uac, false, '수집기가 없어도 UAC 창(consent.exe) 없음');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/no-collector`])).code, '200', '수집기 없이 프록시 중계');
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('/no-collector')), 5000, 'HTTP 줄 그대로');
    // 수집기가 뒤에 뜨면 붙고, 숨은 문자(U+202E)·표식 이름은 글자로(N32·N33)
    col = replay(collectorExe(), pipe, [
      proc(5200, IMG(`gpj.${RLO}exe.txt`)), dns(5200, '<img src=x onerror=alert(1)>.example', '192.0.2.40;'), ...conn(5200, '192.0.2.40', 80, 10, 20),
    ]);
    await waitFor(async () => (await netState(m)).includes('연결됨'), 30000, '뒤에 뜬 수집기에 붙음');
    const row = await waitFor(async () => (await conns(m)).find((c) => c.sent === '10' && c.recv === '20'), 10000, '숨은 문자 이름 줄');
    assert.ok(row.text.includes('⟨U+202E⟩'), `숨은 문자 표시: ${row.text}`);
    assert.equal(row.text.includes(RLO), false, '숨은 문자 원래 글자는 화면에 없음');
    assert.ok(row.text.includes('<img src=x onerror=alert(1)>'), `표식 이름은 글자 그대로: ${row.text}`);
    assert.equal(row.tags, 0, '줄 안에 img·script 요소 0');
    assert.equal(await m.ev('document.querySelectorAll("[data-conn] img, [data-conn] script").length'), 0, '전체 연결 줄 어디에도 img·script 0');
  } finally {
    try { d.close(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
  }
});
