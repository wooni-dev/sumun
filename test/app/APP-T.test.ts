// [APP-T] APP 큰 단위 테스트: 이번 빌드 앱을 WebDriver로 켜고 CORE-T의 사용자 행동(평문·CONNECT·기록 멈춤)을 다시 한 뒤,
// 상세·필터·숨은 문자·gzip 풀어 보기·표식 헤더·프록시를 거친 사설망 보호를 이어 붙인다(O42).
// 사례: docs/ai/app-cases.md X1·X3·X7·X12·X15·X17, 결정 Z2·Z4·Z10. 대기 파일 P는 마지막 작은 단위 APP-7이 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, build, launchApp, freePort, waitFor, curl, sleep, rawServer, ok } from '../core/_app.mjs';

const P = 'ui/text.js';
const WAIT = { todo: !existsSync(path.join(ROOT, P)) && `대기: ${P}` };
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const GZ = zlib.gzipSync(Buffer.from('unzipped-mark-app-t '.repeat(20)));
const EVIL = `<img src=x onerror="window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})">`;

// 목적지: 경로마다 응답 모양을 고르고 받은 요청을 남긴다
async function dest() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ url: req.url, via: req.headers.via, body });
      if (req.url === '/detail-mark') return res.end('body-mark-app-t');
      if (req.url === '/evil') { res.writeHead(200, { 'x-evil': EVIL }); return res.end('evil-body'); }
      if (req.url === '/gzip') { res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': GZ.length }); return res.end(GZ); }
      res.end(`dest:${req.url}`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

const x = (port) => `http://127.0.0.1:${port}`;
const rows = (app) => app.rows();
const detail = (app) => app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : null;');
// 글자에 needle이 든 줄을 클릭한다(합성 클릭 — 창의 클릭 처리기를 부름)
const pick = (app, needle) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)})); if (!e) return false; e.click(); return true;`);
const filterHost = (app, v) => app.script(`
  const i = document.querySelector('input[data-filter="host"]'); const b = document.querySelector('button[data-action="filter"]');
  if (!i || !b) return false;
  i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); b.click(); return true;`);

function raw(port, bytes) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(bytes));
    setTimeout(() => k.destroy(), 5000);
  });
}

test('APP 흐름: CORE-T 행동을 다시 한 뒤 줄을 고르면 상세에 헤더·본문, 호스트 필터는 걸린 줄만', WAIT, async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    // ① 평문 POST(CORE-T)
    const post = await curl(['-x', x(port), '-H', 'Cookie: sid=app-t', '--data-binary', 'hello-sumun', `http://127.0.0.1:${d.port}/submit?x=1`]);
    assert.equal(post.code, '200', `평문 POST ${post.code}`);
    assert.equal(d.seen.filter((q) => q.url === '/submit?x=1').length, 1, '목적지 1번');
    await waitFor(async () => (await rows(app)).some((t) => t.includes('POST') && t.includes('/submit?x=1') && t.includes('200')), 5000, '평문 줄');
    // ② CONNECT(CORE-T)
    const tun = await curl(['-x', x(port), '-p', `http://127.0.0.1:${d.port}/through-tunnel`]);
    assert.equal(tun.code, '200', `CONNECT ${tun.code}`);
    await waitFor(async () => (await rows(app)).some((t) => t.startsWith('CONNECT') && t.includes(`127.0.0.1:${d.port}`)), 5000, 'CONNECT 줄');
    // ③ 기록 멈춤(CORE-T)
    await app.click('button[data-action="pause"]');
    await waitFor(async () => (await app.state())?.includes('기록 멈춤'), 2000, '기록 멈춤');
    const n0 = (await rows(app)).length;
    assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}/paused`])).code, '200', '멈춘 동안 중계');
    await sleep(1000);
    assert.equal((await rows(app)).length, n0, '멈춘 동안 줄 그대로');
    await app.click('button[data-action="pause"]');
    await waitFor(async () => !(await app.state())?.includes('기록 멈춤'), 2000, '재개');

    // 상세(X1): 줄을 고르면 요청 헤더·응답 본문
    assert.equal((await curl(['-x', x(port), '-H', 'X-Mark: app-t', `http://127.0.0.1:${d.port}/detail-mark`])).code, '200');
    await waitFor(async () => (await rows(app)).some((t) => t.includes('/detail-mark')), 5000, '/detail-mark 줄');
    assert.equal(await pick(app, '/detail-mark'), true, '줄을 고름');
    await waitFor(async () => { const t = await detail(app); return t?.includes('X-Mark') && t.includes('app-t') && t.includes('body-mark-app-t'); }, 5000, '[data-detail]에 X-Mark: app-t와 본문 body-mark-app-t');

    // 필터(X17·Z10): 호스트 localhost → 걸린 줄만, 빈 값 → 전부
    assert.equal((await curl(['-x', x(port), `http://localhost:${d.port}/only-local`])).code, '200');
    assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}/other`])).code, '200');
    await waitFor(async () => (await rows(app)).some((t) => t.includes('/other')), 5000, '/other 줄');
    assert.equal(await filterHost(app, 'localhost'), true, '호스트 필터 입력과 적용 버튼이 있음');
    await waitFor(async () => { const r = await rows(app); return r.length > 0 && r.every((t) => t.includes('localhost')) && r.some((t) => t.includes('/only-local')); }, 5000, '필터 localhost → localhost 줄만');
    assert.equal((await rows(app)).some((t) => t.includes('/other')), false, '필터 중 /other 없음');
    assert.equal(await filterHost(app, ''), true);
    await waitFor(async () => (await rows(app)).some((t) => t.includes('/other')), 5000, '빈 필터 → /other 다시');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('APP 표시: 숨은 문자는 보이는 표시로, 표식 헤더는 실행되지 않고 글자로, gzip 응답은 풀어 보기', WAIT, async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const paused = () => app.asyncScript('const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke("paused").then(done, (e) => done(String(e)));');
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    // 숨은 문자(X7·Z4): 경로의 U+202E는 중계되고, 줄에는 ⟨U+202E⟩ 표시
    // 목적지는 원시 TCP 서버 — Node http 서버는 ASCII가 아닌 경로를 스스로 400으로 거절한다
    const rawDest = await rawServer('127.0.0.1', await freePort(), () => ok('raw-ok'));
    let r;
    try {
      r = await raw(port, Buffer.from(`GET http://127.0.0.1:${rawDest.port}/a\u202Egnp.exe HTTP/1.1\r\nHost: 127.0.0.1:${rawDest.port}\r\n\r\n`, 'utf8'));
    } finally {
      await rawDest.close();
    }
    assert.equal(r.startsWith('HTTP/1.1 200'), true, `U+202E 경로 중계: ${r.split('\r\n')[0]}`);
    await waitFor(async () => (await rows(app)).some((t) => t.includes('gnp.exe')), 5000, 'U+202E 경로 줄');
    const line = (await rows(app)).find((t) => t.includes('gnp.exe'));
    assert.equal(line.includes('⟨U+202E⟩'), true, `숨은 문자 자리에 보이는 표시: ${JSON.stringify(line)}`);
    assert.equal(line.includes('\u202E'), false, '줄 글자에 U+202E 그대로 없음');

    // 표식 헤더(X3): 상세에서 실행되지 않고 글자로
    assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}/evil`])).code, '200');
    await waitFor(async () => (await rows(app)).some((t) => t.includes('/evil')), 5000, '/evil 줄');
    assert.equal(await pick(app, '/evil'), true);
    await waitFor(async () => (await detail(app))?.includes('<img src=x onerror='), 5000, '[data-detail]에 표식 글자 그대로');
    await sleep(500);
    assert.equal(await app.script('const e = document.querySelector("[data-detail]"); return e ? e.querySelectorAll("img,svg,script,iframe,a[href]").length : -1;'), 0, '상세 영역에 실행 요소 0');
    assert.equal(await paused(), false, '표식이 실행되지 않음(멈춤 false 그대로)');

    // gzip 풀어 보기(X12): 압축 바이트 그대로 중계, 상세에서 풀면 글자
    const gz = await curl(['-x', x(port), `http://127.0.0.1:${d.port}/gzip`]);
    assert.equal(gz.code, '200');
    await waitFor(async () => (await rows(app)).some((t) => t.includes('/gzip')), 5000, '/gzip 줄');
    assert.equal(await pick(app, '/gzip'), true);
    assert.equal(await app.script('const b = document.querySelector(\'button[data-action="decompress"]\'); if (!b) return false; b.click(); return true;'), true, '풀어 보기 버튼');
    await waitFor(async () => (await detail(app))?.includes('unzipped-mark-app-t'), 5000, '푼 글자 unzipped-mark-app-t');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('APP 보호: 프록시를 거친 출처 없는 교차 사이트 요청은 127.0.0.1로 가지 않고, 로컬 출처·curl은 간다', WAIT, async () => {
  assert.equal(existsSync(CHROME), true, `전제: Chrome 있음 (${CHROME})`);
  const exe = build();
  const hits = [];
  const b = http.createServer((req, res) => { hits.push(req.url); res.end('b'); });
  const a = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><script>
      fetch('http://127.0.0.1:${B}/blocked', { mode: 'no-cors', referrerPolicy: 'no-referrer' }).catch(() => {});
      fetch('http://127.0.0.1:${B}/allowed', { mode: 'no-cors' }).catch(() => {});
    </script>`);
  });
  const B = await freePort();
  const A = await freePort();
  await new Promise((r) => b.listen({ host: '127.0.0.1', port: B }, r));
  await new Promise((r) => a.listen({ host: '127.0.0.1', port: A }, r));
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-app-t-chrome-'));
  let chrome;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      `--proxy-server=127.0.0.1:${port}`, '--proxy-bypass-list=<-loopback>', `http://localhost:${A}/`], { stdio: 'ignore' });
    await waitFor(async () => hits.includes('/allowed'), 15000, '긍정 전제: 로컬 출처 요청 /allowed가 B에 닿음(Y4)');
    await sleep(2000);
    assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${B}/curl`])).code, '200', 'curl -x는 감');
    assert.equal(hits.filter((h) => h === '/curl').length, 1, '긍정 전제: curl 요청 1건');
    assert.equal(hits.filter((h) => h === '/blocked').length, 0, `출처 없는 교차 사이트 요청은 B에 가지 않음: ${JSON.stringify(hits)}`);
  } finally {
    try {
      if (chrome?.pid) spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
      a.closeAllConnections(); a.close(); b.closeAllConnections(); b.close();
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
    } finally {
      await app.close();
    }
  }
});
