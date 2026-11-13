// [CORE-T] CORE 큰 단위 테스트 — 이번 실행에서 빌드한 실제 앱(sumun.exe)을 WebDriver(tauri-driver)로 켜고,
// 실제 클라이언트(curl.exe·Node 소켓)로 프록시를 거친 뒤 실제 창(WebView2)의 DOM을 읽는다.
// 설계와 사례: docs/ai/progress.md "[CORE-T] 계획", docs/ai/core-cases.md. 도우미는 이 파일 안에만 둔다(INFRA-9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import dns from 'node:dns/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const P = 'src/core/retention.rs';
const WAIT = { todo: !existsSync(path.join(ROOT, P)) && `대기: ${P}` };

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const TAURI_DRIVER = path.join(CARGO_BIN, 'tauri-driver.exe');
const EDGE_DRIVER = path.join(process.env.LOCALAPPDATA ?? '', 'sumun-dev', 'msedgedriver.exe');
const ELEMENT = 'element-6066-11e4-a52f-4ce4c4b1b0ae';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(100);
  }
  assert.fail(`${ms}ms 안에 보이지 않음: ${what}`);
}

// 20000~39999에서 127.0.0.1·::1 둘 다 비어 있는 포트 (임시 포트 범위 밖 — self-connect 피함)
async function freePort() {
  for (let i = 0; i < 50; i++) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    const ok = await Promise.all(['127.0.0.1', '::1'].map((host) => new Promise((res) => {
      const s = net.createServer();
      s.once('error', () => res(false));
      s.listen({ host, port: p, exclusive: true }, () => s.close(() => res(true)));
    })));
    if (ok.every(Boolean)) return p;
  }
  throw new Error('빈 포트를 찾지 못함');
}

// R30: 이번 실행에서 현재 소스로 빌드한 실행 파일 경로(cargo 출력에서 읽는다). 한 번만 빌드한다
let built;
function build() {
  if (!built) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let exe = null;
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun' && m.target.kind?.includes('bin') && m.executable) exe = m.executable;
    }
    built = { ok: r.status === 0 && !!exe, exe, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  assert.ok(built.ok, `빌드 성공(이번 실행에서 sumun 실행 파일) — ${built.detail}`);
  return built.exe;
}

// 목적지: 요청·연결을 센다
async function startDest() {
  const port = await freePort();
  const d = { port, requests: [], connections: 0, server: null };
  d.server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      d.requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.end(`dest-ok ${req.url}`);
    });
  });
  d.server.on('connection', () => { d.connections++; });
  await new Promise((r) => d.server.listen(port, '127.0.0.1', r));
  return d;
}

// 연결만 받고 아무것도 보내지 않는 TCP 목적지
async function startSilent() {
  const port = await freePort();
  const s = { port, sockets: [], server: null };
  s.server = net.createServer((k) => { k.on('error', () => {}); s.sockets.push(k); });
  await new Promise((r) => s.server.listen(port, '127.0.0.1', r));
  s.close = () => { for (const k of s.sockets) k.destroy(); return new Promise((r) => s.server.close(r)); };
  return s;
}

// 실제 클라이언트 curl.exe (비동기 — 같은 프로세스의 목적지 서버가 응답해야 하므로)
function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '15', '-o', '-', '-w', '\n%{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => {
      const i = out.lastIndexOf('\n');
      res({ code: out.slice(i + 1).trim(), body: out.slice(0, i) });
    });
  });
}

// 원시 바이트를 보내고 응답(또는 닫힘)을 기다린다
function raw(port, buf, ms = 3000) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    const done = (why) => { k.destroy(); res({ out, why }); };
    k.on('connect', () => k.write(buf));
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('close', () => done('close'));
    k.on('error', (e) => done(e.code));
    setTimeout(() => done('timeout'), ms);
  });
}

function connectResult(host, port) {
  return new Promise((res) => {
    const k = net.connect({ host, port });
    k.on('connect', () => { k.destroy(); res('connected'); });
    k.on('error', (e) => res(e.code));
  });
}

function listenOn(host, port) {
  return new Promise((res) => {
    const s = net.createServer((k) => { k.on('error', () => {}); k.end('OTHER\n'); });
    s.once('error', (e) => res({ ok: false, code: e.code }));
    s.listen({ host, port, exclusive: true }, () => res({ ok: true, server: s }));
  });
}

// WebDriver(tauri-driver)로 앱을 켠다. fetch로 WebDriver HTTP를 직접 부른다
async function launchApp(exe, port) {
  assert.ok(existsSync(TAURI_DRIVER), `전제: tauri-driver 설치됨 (${TAURI_DRIVER})`);
  assert.ok(existsSync(EDGE_DRIVER), `전제: msedgedriver 있음 (${EDGE_DRIVER})`);
  const w = await freePort();
  const driver = spawn(TAURI_DRIVER, ['--port', String(w), '--native-driver', EDGE_DRIVER], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${w}`;
  await waitFor(async () => (await connectResult('127.0.0.1', w)) === 'connected', 10000, 'tauri-driver 대기 포트');
  const wd = async (method, p, body) => {
    const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`WebDriver ${method} ${p}: ${JSON.stringify(j.value)}`);
    return j.value;
  };
  let sid;
  try {
    const s = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'wry', 'tauri:options': { application: exe, args: ['--port', String(port)] } } } });
    sid = s.sessionId;
  } catch (e) {
    driver.kill();
    throw e;
  }
  const app = {
    script: (src) => wd('POST', `/session/${sid}/execute/sync`, { script: src, args: [] }),
    rows: () => app.script('return [...document.querySelectorAll("[data-flow]")].map((e) => e.textContent);'),
    state: () => app.script('const e = document.querySelector("[data-proxy-state]"); return e ? e.textContent : null;'),
    click: async (css) => {
      const el = await wd('POST', `/session/${sid}/element`, { using: 'css selector', value: css });
      await wd('POST', `/session/${sid}/element/${el[ELEMENT]}/click`, {});
    },
    close: async () => {
      try { await wd('DELETE', `/session/${sid}`); } catch {}
      driver.kill();
    },
  };
  return app;
}

const rowWith = (app, ...parts) => async () => (await app.rows()).find((t) => parts.every((p) => t.includes(p)));

test('CORE 흐름: 이번 빌드 앱을 켜고 curl 평문 POST가 중계·창에 한 줄, CONNECT는 터널이 열린 동안 바로 한 줄', WAIT, async () => {
  const exe = build();
  const dest = await startDest();
  const silent = await startSilent();
  const port = await freePort();
  const app = await launchApp(exe, port);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');

    const r = await curl(['-x', `http://127.0.0.1:${port}`, '-H', 'Cookie: sid=core-t', '--data-binary', 'hello-sumun', `http://127.0.0.1:${dest.port}/submit?x=1`]);
    assert.equal(r.code, '200', `평문 POST 응답: ${r.body}`);
    assert.equal(dest.requests.length, 1, '목적지가 받은 요청 1개');
    assert.equal(dest.requests[0].method, 'POST');
    assert.equal(dest.requests[0].url, '/submit?x=1');
    assert.equal(dest.requests[0].body, 'hello-sumun');
    assert.match(String(dest.requests[0].headers.via ?? ''), /1\.1 sumun/, '목적지가 받은 Via');
    await waitFor(rowWith(app, 'POST', '/submit?x=1', '200'), 5000, 'POST /submit?x=1 200 줄');

    // CONNECT: 목적지가 아무것도 보내지 않아도 터널이 열린 동안 바로 기록된다
    const k = net.connect({ host: '127.0.0.1', port });
    let head = '';
    k.on('error', () => {});
    k.on('data', (d) => { head += d.toString('latin1'); });
    await new Promise((res) => k.on('connect', res));
    k.write(`CONNECT localhost:${silent.port} HTTP/1.1\r\nHost: localhost:${silent.port}\r\n\r\n`);
    await waitFor(async () => head.includes('\r\n\r\n'), 5000, 'CONNECT 응답 머리');
    assert.match(head.split('\r\n')[0], /^HTTP\/1\.[01] 200/, `CONNECT 응답: ${head.split('\r\n')[0]}`);
    await waitFor(rowWith(app, `localhost:${silent.port}`), 2000, `터널이 열린 채 localhost:${silent.port} 줄`);
    k.destroy();
  } finally {
    await app.close();
    await silent.close();
    dest.server.close();
  }
});

test('CORE 보호: ::1 같은 포트 차지, 리바인딩 이름 거절·기록, *.localhost 허용, 이상한 입력 뒤에도 계속, 기록 멈춤', WAIT, async () => {
  const exe = build();
  const dest = await startDest();
  const port = await freePort();
  const app = await launchApp(exe, port);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');

    // Q3·C9: 우리가 ::1도 잡고 있어 남이 열 수 없고, localhost로 설정해도 우리가 받는다
    const other = await listenOn('::1', port);
    other.server?.close();
    assert.equal(other.ok, false, '다른 프로그램의 [::1] 같은 포트 열기는 실패');
    assert.equal(other.code, 'EADDRINUSE');
    const viaLocalhost = await curl(['-x', `http://localhost:${port}`, `http://127.0.0.1:${dest.port}/via-localhost`]);
    assert.equal(viaLocalhost.code, '200', '-x localhost:P 요청도 우리가 중계');

    // Q1·C1: 공개 이름이 루프백으로 풀리면 거절, 목적지 연결 0, 거절도 기록(Q11)
    const lv = await dns.lookup('lvh.me').catch((e) => ({ address: e.code }));
    assert.equal(lv.address, '127.0.0.1', '전제: lvh.me가 127.0.0.1로 풀림(공개 DNS)');
    const before = dest.connections;
    const rb = await curl(['-x', `http://127.0.0.1:${port}`, `http://lvh.me:${dest.port}/rebind`]);
    assert.notEqual(rb.code, '200', `리바인딩 이름은 200이 아님: ${rb.code}`);
    assert.equal(dest.connections, before, '리바인딩 이름으로 목적지 연결 0');
    await waitFor(rowWith(app, 'lvh.me'), 5000, 'lvh.me 거절 줄');

    // Q2·F2: *.localhost는 루프백으로 (Windows는 스스로 풀지 못함)
    const dev = await curl(['-x', `http://127.0.0.1:${port}`, `http://app.localhost:${dest.port}/dev`]);
    assert.equal(dev.code, '200', `app.localhost 개발 서버: ${dev.body}`);
    assert.ok(dest.requests.some((q) => q.url === '/dev'), '목적지가 /dev를 받음');

    // Q12·C14: 이상한 입력 뒤에도 앱과 중계가 계속된다
    await raw(port, Buffer.from(`GET http://127.0.0.1:${dest.port}/latin1 HTTP/1.1\r\nHost: 127.0.0.1:${dest.port}\r\nX-Name: caf\xE9\r\n\r\n`, 'latin1'));
    await raw(port, Buffer.from(`POST http://127.0.0.1:${dest.port}/huge HTTP/1.1\r\nHost: 127.0.0.1:${dest.port}\r\nContent-Length: 99999999999999999999\r\n\r\n`, 'latin1'));
    const after = await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.port}/after-odd`]);
    assert.equal(after.code, '200', '이상한 입력 뒤 정상 요청');
    assert.ok((await app.state())?.includes('켜짐'), '이상한 입력 뒤에도 켜짐');

    // Q4: 기록 멈춤 — 중계는 계속, 줄은 늘지 않음 (긍정 전제: 멈춤 전에는 늘어남)
    const n0 = (await app.rows()).length;
    assert.equal((await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.port}/before-pause`])).code, '200');
    await waitFor(async () => (await app.rows()).length > n0, 5000, '멈춤 전 줄이 늘어남');
    await app.click('button[data-action="pause"]');
    await sleep(500);
    const n1 = (await app.rows()).length;
    assert.equal((await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.port}/after-pause`])).code, '200', '멈춤 뒤에도 중계');
    assert.ok(dest.requests.some((q) => q.url === '/after-pause'), '목적지가 /after-pause를 받음');
    await sleep(1000);
    assert.equal((await app.rows()).length, n1, '멈춤 뒤 줄 수 그대로');
  } finally {
    await app.close();
    dest.server.close();
  }
});

test('CORE 시작 거절: 다른 프로그램이 [::1]:Q를 먼저 잡았으면 꺼짐으로 보이고 127.0.0.1:Q도 열지 않는다', WAIT, async () => {
  const exe = build();
  const q = await freePort();
  const other = await listenOn('::1', q);
  assert.ok(other.ok, '전제: 다른 프로그램이 [::1]:Q를 잡음');
  const app = await launchApp(exe, q);
  try {
    await waitFor(async () => (await app.state())?.includes('꺼짐'), 10000, '[data-proxy-state] 꺼짐');
    assert.equal(await connectResult('127.0.0.1', q), 'ECONNREFUSED', '127.0.0.1:Q에 리스너 없음');
    assert.equal(await connectResult('::1', q), 'connected', '긍정 전제: [::1]:Q는 다른 프로그램이 그대로');
  } finally {
    await app.close();
    other.server.close();
  }
});
