// [CORE-1] 실제 앱(이번 빌드 sumun.exe)을 WebDriver로 켜고 창과 리스너를 본다.
// 사례: docs/ai/core1-cases.md W1·W2·W3·W4·W5·W7·W8·W10·W11, 도구 위생 W6·R2(도우미 close()), 오탐 G4·G5·G7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { build, launchApp, freePort, waitFor, sleep, connectResult, curl, rawServer, ok } from './_app.mjs';

const ON = '켜짐';
const OFF = '꺼짐';
const MARK = '<img src=x onerror=document.title=1>';

const injected = (app) => app.script('return { inFlows: document.querySelectorAll("[data-flow] img, [data-flow] svg, [data-flow] script").length, all: document.querySelectorAll("img, svg").length, title: document.title };');

test('W1·W2·W5: 앱 화면 출처는 tauri.localhost, 기록 칸의 표식은 글자로만, 그리는 동안 바깥 요청 0', async () => {
  const exe = build();
  // W1: devUrl 기본 포트(1420)를 "다른 프로그램"이 잡고 있어도 창은 그 주소를 열지 않는다
  const decoys = [];
  for (const host of ['127.0.0.1', '::1']) {
    try { decoys.push(await rawServer(host, 1420, () => ok('DECOY'))); } catch {}
  }
  const d = await rawServer('127.0.0.1', await freePort(), (p) => (p.startsWith('/reason')
    ? `HTTP/1.1 200 ${MARK}\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok`
    : ok('dest-ok')));
  const beacon = await rawServer('127.0.0.1', await freePort(), () => ok('beacon'));
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes(ON), 10000, `[data-proxy-state] ${ON}`);
    assert.equal(await app.script('return location.origin;'), 'http://tauri.localhost');
    assert.equal(decoys.reduce((n, s) => n + s.requests.length, 0), 0, 'devUrl 자리의 다른 프로그램이 받은 요청 0');

    const proxy = ['-x', `http://127.0.0.1:${port}`];
    assert.equal((await curl([...proxy, `http://127.0.0.1:${d.port}/reason?q=%3Cimg%20src%3Dx%20onerror%3Ddocument.title%3D1%3E`])).code, '200');
    assert.equal((await curl([...proxy, '-X', "GE'T", `http://127.0.0.1:${d.port}/m`])).code, '200');
    assert.equal((await curl([...proxy, `http://127.0.0.1:${beacon.port}/beacon.png`])).code, '200');
    await waitFor(async () => (await app.rows()).length >= 3, 5000, '기록 줄 3개');
    const rows = await app.rows();
    // 긍정 전제(G4): 표식은 글자 그대로 보인다
    assert.ok(rows.some((t) => t.includes('%3Cimg%20src%3Dx')), `퍼센트 인코딩 표식이 글자로: ${JSON.stringify(rows)}`);
    assert.ok(rows.some((t) => t.includes("GE'T")), '메서드 글자 그대로');
    assert.ok(rows.some((t) => t.includes('/beacon.png')), 'beacon 줄');
    assert.ok(!rows.some((t) => t.includes('onerror=document.title=1>') && !t.includes('%3C')), '상태 문구(HTML)는 줄에 없음');
    assert.deepEqual(await injected(app), { inFlows: 0, all: 0, title: 'sumun' });
    await sleep(1000);
    assert.equal(beacon.requests.length, 1, '창이 기록을 그리며 바깥(beacon)으로 보낸 요청 0 — curl 1번뿐');
  } finally {
    // [INFRA-18] app.close가 실패해도 서버는 닫는다
    try { await app.close(); } finally { for (const s of [...decoys, d, beacon]) await s.close(); }
  }
});

test('W3·G7: 창은 정한 두 명령만 부를 수 있다 — core 기본 명령·없는 명령은 거부', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes(ON), 10000, `[data-proxy-state] ${ON}`);
    const results = await app.asyncScript(`
      const done = arguments[arguments.length - 1];
      const I = window.__TAURI_INTERNALS__;
      const tries = [
        ['plugin:path|resolve_directory', { directory: 6 }],
        ['plugin:event|emit', { event: 'pause', payload: null }],
        ['plugin:window|set_title', { label: 'main', value: 'x' }],
        ['plugin:webview|create_webview_window', { options: { label: 'x', url: 'https://example.com' } }],
        ['plugin:app|version', {}],
        ['no_such_command', {}],
        ['proxy_state', {}],
        ['flows_since', { after: 0 }],
      ];
      Promise.all(tries.map(([c, a]) => I.invoke(c, a).then((v) => ['ok', c, JSON.stringify(v)], (e) => ['err', c, String(e)]))).then(done);
    `);
    const by = Object.fromEntries(results.map(([s, c, v]) => [c, { s, v }]));
    for (const c of ['plugin:path|resolve_directory', 'plugin:event|emit', 'plugin:window|set_title', 'plugin:webview|create_webview_window', 'plugin:app|version', 'no_such_command']) {
      assert.equal(by[c].s, 'err', `${c} 거부: ${by[c].v}`);
    }
    assert.equal(by.proxy_state.s, 'ok');
    assert.ok(by.proxy_state.v.includes(ON));
    assert.equal(by.flows_since.s, 'ok');
    assert.ok(!JSON.stringify(results).includes('OneDrive'), '사용자 폴더 경로 노출 없음');
  } finally {
    await app.close();
  }
});

// 이동을 시도하면 WebView2가 취소 전에 요청 하나를 보낸다 [확인됨: scripts/probe/core1-nav.mjs] — 사용자 결정 (가)(2026-11-14):
// 창이 이동하지 않고, 밖으로 나간 요청은 스크립트가 지정한 주소뿐이며 기록 내용이 실리지 않는지 본다(사례 W4 원래 관찰)
test('W4: 창은 외부 페이지로 이동하지 않고 window.open도 열리지 않으며, 밖으로 나간 요청에 기록 내용이 없다', async () => {
  const exe = build();
  const x = await rawServer('127.0.0.1', await freePort(), () => `HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 13\r\nConnection: close\r\n\r\n<p>outside</p>`);
  const d = await rawServer('127.0.0.1', await freePort(), () => ok('dest-ok'));
  // 긍정 전제: 외부 역할 서버는 닿는다
  assert.equal((await curl([`http://127.0.0.1:${x.port}/premise`])).code, '200');
  const before = x.requests.length;
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes(ON), 10000, `[data-proxy-state] ${ON}`);
    // 창에 기록 하나(표식 secret-zq9)가 있는 상태에서 이동을 시도한다
    assert.equal((await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${d.port}/secret-zq9`])).code, '200');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('secret-zq9')), 5000, '표식 줄');
    await app.script(`location.href = 'http://127.0.0.1:${x.port}/page'; return true;`);
    await sleep(1500);
    assert.equal(await app.script('return location.origin;'), 'http://tauri.localhost');
    assert.equal(await app.script(`return window.open('http://127.0.0.1:${x.port}/w') === null;`), true);
    await sleep(500);
    const extra = x.requests.slice(before);
    assert.ok(extra.every((l) => l === 'GET /page HTTP/1.1'), `밖으로 나간 요청은 스크립트가 지정한 이동 주소뿐: ${JSON.stringify(extra)}`);
    assert.ok(!extra.some((l) => l.includes('secret-zq9')), '밖으로 나간 요청에 기록 내용 없음');
    assert.ok((await app.state())?.includes(ON), '창은 앱 화면 그대로');
    assert.ok((await app.rows()).some((t) => t.includes('secret-zq9')), '창의 기록 그대로');
  } finally {
    try { await app.close(); } finally {
      await x.close();
      await d.close();
    }
  }
});

test('W7·W10: 잘못된 --port 값은 꺼짐·리스너 0, 이유 문구에 입력 글자 없음', async () => {
  const exe = build();
  const p = await freePort();
  for (const v of ['0', `+${p}`, `0${p}`, MARK]) {
    const app = await launchApp(exe, v);
    try {
      const st = await waitFor(async () => { const s = await app.state(); return s?.includes(OFF) && s; }, 10000, `--port=${v} → ${OFF}`);
      assert.ok(!st.includes('<') && !st.includes(String(p)), `이유 문구에 입력 없음: ${st}`);
      assert.deepEqual(await injected(app), { inFlows: 0, all: 0, title: 'sumun' });
      assert.equal(await connectResult('127.0.0.1', p), 'ECONNREFUSED', `--port=${v}: 127.0.0.1:${p} 리스너 없음`);
      assert.equal(await connectResult('::1', p), 'ECONNREFUSED', `--port=${v}: [::1]:${p} 리스너 없음`);
    } finally {
      await app.close();
    }
  }
  // 긍정 전제(W7): 정상 `--port=P`는 켜지고 두 주소를 모두 가진다
  const good = await launchApp(exe, String(p));
  try {
    await waitFor(async () => (await good.state())?.includes(ON), 10000, `--port=${p} → ${ON}`);
    assert.equal(await connectResult('127.0.0.1', p), 'connected');
    assert.equal(await connectResult('::1', p), 'connected');
  } finally {
    await good.close();
  }
});

function holdOn(host, port) {
  return new Promise((res, rej) => {
    const s = net.createServer((k) => { k.on('error', () => {}); k.end('OTHER\n'); });
    s.once('error', rej);
    s.listen({ host, port, exclusive: true }, () => res(s));
  });
}

test('W8: 한 주소를 남이 잡았으면 어느 순간에도 켜짐이 아니고, 다른 주소에 리스너가 남지 않는다', async () => {
  const exe = build();
  let q = 0;
  for (const [taken, freeHost] of [['::1', '127.0.0.1'], ['127.0.0.1', '::1']]) {
    q = await freePort();
    const other = await holdOn(taken, q);
    // 앱을 켜는 동안 내내 다른 주소로 연결을 시도한다(25ms 간격)
    let sampling = true;
    let connected = 0;
    const sampler = (async () => {
      while (sampling) {
        if ((await connectResult(freeHost, q, 200)) === 'connected') connected++;
        await sleep(25);
      }
    })();
    const seen = [];
    let app;
    try {
      // 앱 켜기가 실패해도 finally에서 연결 시도 루프를 멈춘다
      app = await launchApp(exe, String(q));
      await waitFor(async () => { const s = await app.state(); seen.push(s); return s?.includes(OFF); }, 10000, `${taken}:${q} 선점 → ${OFF}`);
      sampling = false;
      await sampler;
      assert.ok(!seen.some((s) => s?.includes(ON)), `상태 표본에 ${ON} 없음: ${JSON.stringify(seen)}`);
      if (taken === '::1') assert.equal(connected, 0, '::1을 먼저 잡으므로 127.0.0.1 연결은 한 번도 성립하지 않는다');
      assert.equal(await connectResult(freeHost, q), 'ECONNREFUSED', `${freeHost}:${q} 리스너 없음`);
      assert.equal(await connectResult(taken, q), 'connected', `긍정 전제: ${taken}:${q}는 다른 프로그램이 그대로`);
    } finally {
      sampling = false;
      await sampler;
      try { if (app) await app.close(); } finally { await new Promise((r) => other.close(r)); }
    }
  }
  // 긍정 전제: 다른 프로그램이 놓으면 같은 포트로 켜진다
  const again = await launchApp(exe, String(q));
  try {
    await waitFor(async () => (await again.state())?.includes(ON), 10000, `${q} 비운 뒤 ${ON}`);
  } finally {
    await again.close();
  }
});

// [WID-2b] 두 번째 실행은 창 없이 첫 번째에 알리고 끝난다(WJ8 (가), WQ6) — WebDriver 세션이 생기지 않으므로 spawn으로 켠다
test('W11: 같은 포트의 두 번째 실행은 5초 안에 종료 코드 0으로 끝남, 첫 번째는 계속 두 주소로 중계·기록', async () => {
  const exe = build();
  const d = await rawServer('127.0.0.1', await freePort(), () => ok('dest-ok'));
  const port = await freePort();
  const first = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await first.state())?.includes(ON), 10000, `첫 번째 ${ON}`);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-w11-'));
    const second = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
    const exited = new Promise((r) => second.on('exit', (code) => r(code)));
    try {
      const code = await Promise.race([exited, sleep(5000).then(() => 'timeout')]);
      assert.equal(code, 0, '두 번째는 5초 안에 종료 코드 0');
    } finally {
      if (second.exitCode === null && second.signalCode === null) {
        spawnSync('taskkill.exe', ['/PID', String(second.pid), '/T', '/F'], { stdio: 'ignore' });
        await Promise.race([exited, sleep(10000)]);
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    }
    for (const via of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
      const r = await curl(['-x', `http://${via}`, `http://127.0.0.1:${d.port}/after-second-${via.length}`]);
      assert.equal(r.code, '200', `-x ${via}`);
    }
    await waitFor(async () => (await first.rows()).length >= 3, 5000, '첫 번째 창에 줄 3개');
    assert.ok((await first.state())?.includes(ON), `첫 번째는 ${ON} 그대로`);
  } finally {
    try { await first.close(); } finally { await d.close(); }
  }
  assert.equal(await connectResult('127.0.0.1', port), 'ECONNREFUSED', '모두 끝난 뒤 127.0.0.1 리스너 없음');
  assert.equal(await connectResult('::1', port), 'ECONNREFUSED', '모두 끝난 뒤 [::1] 리스너 없음');
});
