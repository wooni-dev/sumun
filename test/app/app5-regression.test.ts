// [APP-5] 회귀(구현 전에도 통과해야 정상, O9): 화면이 외부로 요청하지 않음(X5, C25), 웹뷰 저장소에 기록이 남지 않음(X6, C29).
// 앱을 드라이버 없이 직접 켜고 원격 디버깅(CDP)으로 창을 다룬다. 웹뷰 폴더는 테스트마다 임시 폴더.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { build, freePort, waitFor, curl, sleep } from '../core/_app.mjs';
import { launchDirect } from './_direct.mjs';

// 연결마다 첫 줄을 모으는 원시 서버(프록시로도, 목적지로도 받는다 — 응답은 404)
async function counter() {
  const s = { lines: [] };
  s.server = net.createServer((k) => {
    let buf = '';
    let seen = false;
    k.on('error', () => {});
    k.on('data', (d) => {
      buf += d.toString('latin1');
      if (!seen && buf.includes('\r\n')) { s.lines.push(buf.slice(0, buf.indexOf('\r\n'))); seen = true; }
      if (buf.includes('\r\n\r\n')) k.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  });
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  s.port = s.server.address().port;
  s.close = () => new Promise((r) => s.server.close(r));
  return s;
}

async function dest(routes) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const r = routes[req.url.split('?')[0]];
      if (!r) return res.end('ok');
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': r.body.length, ...(r.gzip ? { 'content-encoding': 'gzip' } : {}), ...(r.headers ?? {}) });
      res.end(r.body);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

// 고른 줄의 상세에서 모든 버튼(더 보기·16진·풀어 보기·복사)을 몇 번 누른다
const clickAllIn = (app, needle) => app.ev(`(async () => {
  const row = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)}));
  if (!row) return 'no-row';
  row.click();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(800);
  let n = 0;
  for (let round = 0; round < 3; round++) {
    for (const b of [...document.querySelectorAll('[data-detail] button')]) { try { b.click(); n++; } catch {} await wait(150); }
    await wait(600);
  }
  return n;
})()`);

test('X5·C25: 기록 100건·본문이 외부 자원(img·link·url())인 상세·풀어 보기·복사를 해도 화면이 보낸 요청 0(긍정 전제: 웹뷰 런타임의 요청은 잡힘)', async () => {
  const exe = build();
  const c = await counter();
  const html = (h) => Buffer.from(`<img src="http://${h}/beacon-img"><link rel="stylesheet" href="http://${h}/beacon-css"><div style="background:url(http://${h}/beacon-url)"></div><script src="http://${h}/beacon-js"></script>`);
  const body = Buffer.concat([html(`127.0.0.1:${c.port}`), html('beacon.example')]);
  const d = await dest({ '/x5-html': { body }, '/x5-gz': { body: zlib.gzipSync(body), gzip: true } });
  const app = await launchDirect(exe, { extraArgs: `--proxy-server=127.0.0.1:${c.port}` });
  const proxy = `http://127.0.0.1:${app.port}`;
  try {
    for (let i = 0; i < 98; i++) await curl(['-x', proxy, `http://127.0.0.1:${d.port}/x5-${i}`]);
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/x5-html`]);
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/x5-gz`]);
    await waitFor(async () => (await app.ev('document.querySelectorAll("[data-flow]").length')) >= 100, 10000, '100줄');
    for (const m of ['/x5-html', '/x5-gz']) assert.equal(typeof (await clickAllIn(app, m)), 'number', `${m} 상세 버튼 누름`);
    // 긍정 전제: 계수 서버가 웹뷰의 요청을 실제로 받는다(런타임의 CONNECT config.edge.skype.com:443 등)
    await waitFor(async () => c.lines.length > 0, 20000, '긍정 전제: 계수 서버가 웹뷰 런타임의 요청을 받음');
    await sleep(2000);
    const fromScreen = c.lines.filter((l) => l.includes('beacon'));
    assert.deepEqual(fromScreen, [], `화면이 보낸 요청 0 — 받은 것: ${JSON.stringify(c.lines)}`);
    assert.equal(c.lines.every((l) => l.startsWith('CONNECT ')), true, `받은 요청은 런타임의 CONNECT뿐: ${JSON.stringify(c.lines)}`);
  } finally {
    d.close();
    await app.close();
    await c.close();
  }
});

function scan(dir, needles) {
  const hits = Object.fromEntries(needles.map((n) => [n, []]));
  const bufs = needles.map((n) => [n, Buffer.from(n, 'utf8'), Buffer.from(n, 'utf16le')]);
  const walk = (p) => {
    let ents;
    try { ents = readdirSync(p, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const f = path.join(p, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      let b;
      try { if (statSync(f).size > 64 * 1024 * 1024) continue; b = readFileSync(f); } catch { continue; }
      for (const [n, u8, u16] of bufs) if (b.includes(u8) || b.includes(u16)) hits[n].push(path.relative(dir, f));
    }
  };
  walk(dir);
  return hits;
}

test('X6·C29: 표식 URL·헤더·본문(평문·gzip)을 상세로 보고 필터에 넣고 복사한 뒤 창을 닫아도 웹뷰 폴더에 표식 0(긍정 전제: localStorage 대조 표식은 잡힘)', async () => {
  const exe = build();
  const mark = `stmark${crypto.randomBytes(5).toString('hex')}`;
  const ctl = `ctlmark${crypto.randomBytes(5).toString('hex')}`;
  const body = Buffer.from(`<p>body-${mark}</p>`);
  const d = await dest({ [`/${mark}`]: { body, headers: { 'x-mark': mark } }, [`/gz-${mark}`]: { body: zlib.gzipSync(body), gzip: true } });
  const app = await launchDirect(exe);
  let dir = null;
  try {
    const proxy = `http://127.0.0.1:${app.port}`;
    await curl(['-x', proxy, '-H', `Cookie: sid=${mark}`, `http://127.0.0.1:${d.port}/${mark}?q=${mark}`]);
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/gz-${mark}`]);
    await waitFor(async () => String(await app.ev('document.getElementById("flows").textContent')).includes(`gz-${mark}`), 10000, '표식 줄');
    assert.equal(typeof (await clickAllIn(app, `/${mark}?`)), 'number');
    assert.equal(typeof (await clickAllIn(app, `/gz-${mark}`)), 'number');
    // 필터에 표식(호스트로 맞는 모양)
    await app.ev(`(() => { const h = document.querySelector('input[data-filter="host"]'); h.value = '${mark}.test'; document.querySelector('button[data-action="filter"]').click(); return 1; })()`);
    await sleep(1000);
    assert.equal(String(await app.ev('document.querySelector("[data-filter-state]").textContent')).includes(`${mark}.test`), true, '필터에 표식이 들어감');
    await app.ev(`localStorage.setItem('probe', '${ctl}')`);
    await sleep(2000);
  } finally {
    dir = await app.close({ keepDir: true });
    d.close();
  }
  try {
    const h = scan(dir, [mark, ctl]);
    assert.ok(h[ctl].length > 0, `긍정 전제: localStorage 대조 표식이 웹뷰 폴더에서 잡힘(${dir})`);
    assert.deepEqual(h[mark], [], '기록 표식(URL·Cookie·헤더·본문·필터)은 웹뷰 폴더에 없음');
  } finally {
    // [APP-5] 테스트 수정(사용자 허용): 병렬 부하에서 EPERM — Windows EBUSY·EPERM 재시도
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
});
