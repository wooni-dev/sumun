// [PKG-T] PKG 큰 단위 테스트: WID-T 흐름 행동(평문 POST·CONNECT·위젯 멈춤)을 같은 실행에서 다시 한 뒤(O42),
// 원격 디버깅을 켠 릴리스 exe의 시작 거부, 시스템 프록시가 남이 쥔 sumun 포트를 가리킬 때 main 경고를 이어 붙인다.
// 사례: docs/ai/pkg-cases.md K1~K3·K18·K31, W1·W5·W6. 대기 파일 P는 마지막 작은 단위 PKG-4가 만든다.
// 계약(바꿀 땐 PKG 보고서 결정 항목): 릴리스 거부 = 0이 아닌 종료 코드로 20초 안에 끝남·그동안 프록시·디버깅 포트 안 열림.
//   시스템 프록시 입력은 디버그 빌드에서만 SUMUN_TEST_SYSPROXY(JSON 파일 경로)로 바꾼다 — 실제 레지스트리는 쓰지 않는다.
//   경고는 main [data-proxy-state] 글자에 "시스템 프록시"가 들어감.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ROOT, build, freePort, waitFor, curl, sleep, connectResult, rawServer, ok } from '../core/_app.mjs';

const P = 'src/core/sysproxy.rs';
const WAIT = { todo: !existsSync(path.join(ROOT, P)) && `대기: ${P}` };
const x = (port) => `http://127.0.0.1:${port}`;
const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');

// 릴리스 exe: 이번 실행의 cargo 출력에 나온 것만 쓴다(도우미 build와 같은 방식, --release)
let release;
function buildRelease() {
  if (!release) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--release', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let exe = null;
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun' && m.target.kind?.includes('bin') && m.executable) exe = m.executable;
    }
    release = { ok: r.status === 0 && !!exe, exe, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  assert.ok(release.ok, `릴리스 빌드 성공 — ${release.detail}`);
  return release.exe;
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

// 시스템 프록시 흉내 파일(디버그 빌드만 읽음)
function sysproxyFile(dir, v) {
  const f = path.join(dir, 'sysproxy.json');
  writeFileSync(f, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 1, ...v }), 'utf8');
  return f;
}

// 디버그 앱을 직접 켠다: 원격 디버깅 포트 D, 임시 웹뷰·데이터 폴더, 시스템 프록시 흉내. port를 주면 그 포트로
// ownWebview: false면 웹뷰 폴더를 지정하지 않는다(PKG-2 — sumun이 LOCALAPPDATA\sumun\webview에 두는지 본다)
async function launch(exe, { port, sysproxy, ownWebview = true } = {}) {
  port ??= await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg-t-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: dir };
  delete env.WEBVIEW2_USER_DATA_FOLDER;
  if (ownWebview) env.WEBVIEW2_USER_DATA_FOLDER = path.join(dir, 'wv');
  env.SUMUN_TEST_SYSPROXY = sysproxyFile(dir, sysproxy ?? { flags: 9 });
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
    async close(holder) {
      for (const a of attached) a.close();
      kill(false);
      await sleep(3000);
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (holder || (await connectResult('127.0.0.1', port)) !== 'connected'), 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
  };
}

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
const click = (w, sel) => w.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);

test('PKG 흐름: 웹뷰 폴더는 %LOCALAPPDATA%\\sumun\\webview, WID-T 행동(평문 POST·CONNECT·위젯 멈춤·재개)을 다시 한 뒤, 자동 감지만인 시스템 프록시에서는 main에 경고 없음', WAIT, async () => {
  const exe = build();
  const d = await dest();
  const app = await launch(exe, { sysproxy: { flags: 9 }, ownWebview: false });
  try {
    const m = await app.page('main');
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, 'main [data-proxy-state] 켜짐');
    // 설치형 데이터는 한 폴더(D5·F5): 웹뷰 저장소가 LOCALAPPDATA\sumun\webview 아래에 생긴다
    assert.equal(existsSync(path.join(app.dir, 'sumun', 'webview')), true, `웹뷰 폴더가 ${path.join(app.dir, 'sumun', 'webview')}에 있음`);
    const w = await app.page('widget');
    // ① 평문 POST(쿼리 표식) → main 줄·위젯 줄(쿼리 숨김)
    const post = await curl(['-x', x(app.port), '-H', 'Cookie: sid=pkg-t', '--data-binary', 'hello-sumun', `http://127.0.0.1:${d.port}/submit?token=PKGTMARK`]);
    assert.equal(post.code, '200', `평문 POST ${post.code}`);
    await waitFor(async () => (await mainRows(m)).some((t) => t.includes('POST') && t.includes('/submit?token=PKGTMARK') && t.includes('200')), 5000, 'main 평문 줄(쿼리까지)');
    const wr = await waitFor(async () => { const r = await widgetRows(w); return r.some((t) => t.includes('POST') && t.includes(`127.0.0.1:${d.port}`)) ? r : null; }, 5000, '위젯 POST 줄');
    assert.equal(wr.join('\n').includes('PKGTMARK'), false, '위젯에 쿼리 표식 없음');
    // ② CONNECT
    assert.equal((await curl(['-x', x(app.port), '-p', `http://127.0.0.1:${d.port}/through-tunnel`])).code, '200', 'CONNECT');
    await waitFor(async () => (await mainRows(m)).some((t) => t.startsWith('CONNECT') && t.includes(`127.0.0.1:${d.port}`)), 5000, 'main CONNECT 줄');
    // ③ 위젯 멈춤 → 그대로 → 재개 → +1
    const total = (await mainRows(m)).length;
    await waitFor(async () => (await count(w)) === total, 3000, `위젯 건수 ${total}`);
    assert.equal(await click(w, 'button[data-action="pause"]'), true, '위젯 멈춤 버튼');
    await waitFor(async () => String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '위젯 멈춤 → main 기록 멈춤');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/widget-paused`])).code, '200', '멈춘 동안 중계');
    await sleep(1000);
    assert.equal((await mainRows(m)).length, total, '멈춘 동안 main 줄 그대로');
    assert.equal(await count(w), total, '멈춘 동안 위젯 건수 그대로');
    assert.equal(await click(w, 'button[data-action="pause"]'), true);
    await waitFor(async () => !String((await state(m)) ?? '').includes('기록 멈춤'), 2000, '위젯 재개 → main 재개');
    assert.equal((await curl(['-x', x(app.port), `http://127.0.0.1:${d.port}/after-resume`])).code, '200');
    await waitFor(async () => (await count(w)) === total + 1 && (await mainRows(m)).length === total + 1, 3000, '재개 뒤 위젯 건수·main 줄 +1');
    // 자동 감지만(W5): 경고 없음 — "있으면 잡힌다"는 긍정 전제는 'PKG 시스템 프록시 경고' 테스트(같은 판정 글자)
    assert.equal(String(await state(m)).includes('시스템 프록시'), false, `자동 감지만이면 경고 없음: ${await state(m)}`);
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('PKG 원격 디버깅 거부: 릴리스 exe에 원격 디버깅 인자(-·/·따옴표·--)를 주면 포트를 열지 않고 20초 안에 0 아닌 코드로 끝남, 평범한 인자는 정상', WAIT, async () => {
  const exe = buildRelease();
  const run = async (args) => {
    const port = await freePort();
    let D = await freePort();
    while (D === port) D = await freePort();
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-pkg-t-rel-'));
    const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: args(D), WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), LOCALAPPDATA: dir };
    delete env.SUMUN_TEST_SYSPROXY;
    const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
    let code = null;
    child.on('exit', (c) => { code = c ?? -1; });
    const opened = [];
    try {
      const end = Date.now() + 20000;
      while (code === null && Date.now() < end) {
        if ((await connectResult('127.0.0.1', port)) === 'connected') opened.push(`프록시 ${port}`);
        if ((await connectResult('127.0.0.1', D)) === 'connected') opened.push(`디버깅 ${D}`);
        if (opened.length) break;
        await sleep(300);
      }
      return { code, opened, port };
    } finally {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await sleep(1500);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    }
  };
  for (const [name, args] of [
    ['한 줄표(K1)', (D) => `-remote-debugging-port=${D}`],
    ['빗금(K2)', (D) => `/remote-debugging-port=${D}`],
    ['따옴표(K3)', (D) => `"--remote-debugging-port=${D}"`],
    ['기본 --', (D) => `--remote-debugging-port=${D}`],
  ]) {
    const r = await run(args);
    assert.deepEqual(r.opened, [], `${name}: 포트를 열지 않음`);
    assert.ok(r.code !== null && r.code !== 0, `${name}: 20초 안에 0 아닌 코드로 끝남(종료 코드 ${r.code})`);
  }
  // 긍정 전제(W1): 원격 디버깅과 무관한 인자면 프록시 포트가 열린다
  const plain = await run(() => '--enable-logging');
  assert.ok(plain.opened.includes(`프록시 ${plain.port}`), `평범한 인자면 프록시 포트가 열림(종료 코드 ${plain.code}, 열림 ${JSON.stringify(plain.opened)})`);
});

test('PKG 시스템 프록시 경고: sumun 포트를 다른 프로그램이 쥐고 시스템 프록시가 그 포트를 가리키면 main에 경고, 프록시가 꺼져 있으면 없음', WAIT, async () => {
  const exe = build();
  const port = await freePort();
  const holder = await rawServer('127.0.0.1', port, () => ok('not-sumun'));
  try {
    // 꺼진 프록시에 흔적만(W6): "꺼짐"이지만 시스템 프록시 경고 없음
    const off = await launch(exe, { port, sysproxy: { ProxyEnable: 0, ProxyServer: `http=localhost:${port};https=localhost:${port}`, flags: 1 } });
    try {
      const m = await off.page('main');
      const s = await waitFor(async () => { const t = String((await state(m)) ?? ''); return t.includes('꺼짐') ? t : null; }, 20000, 'main 꺼짐(포트를 다른 프로그램이 씀)');
      await sleep(1000);
      assert.equal(String(await state(m)).includes('시스템 프록시'), false, `꺼진 시스템 프록시면 경고 없음: ${s}`);
    } finally {
      await off.close(true);
    }
    // 켜진 프록시가 그 포트를 가리킴(K31·K18 모양 http=…;https=…, localhost): 경고
    const on = await launch(exe, { port, sysproxy: { ProxyEnable: 1, ProxyServer: `http=localhost:${port};https=localhost:${port}`, flags: 3 } });
    try {
      const m = await on.page('main');
      await waitFor(async () => String((await state(m)) ?? '').includes('꺼짐'), 20000, 'main 꺼짐');
      await waitFor(async () => String((await state(m)) ?? '').includes('시스템 프록시'), 5000, `main에 시스템 프록시 경고(K31)`);
    } finally {
      await on.close(true);
    }
  } finally {
    await holder.close();
  }
});
