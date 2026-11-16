// [APP-1] 실제 앱(이번 빌드 sumun.exe): 줄을 고르면 상세(헤더·본문). 사례 docs/ai/app-cases.md X1·X2·X3·X9·X21, 결정 Z13·Z17·Z19.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl, sleep } from '../core/_app.mjs';

const EVIL = `<img src=x onerror="window.__TAURI_INTERNALS__.invoke('set_paused',{paused:true})">`;
const RAND = crypto.randomBytes(1024 * 1024);
const ASCII = Buffer.from('a'.repeat(200 * 1024 - 16) + 'END-MARK-APP1-XX');

async function dest() {
  let sse = null;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/x1') return res.end('body-mark-x1');
      if (req.url === '/evil') { res.writeHead(200, { 'x-evil': EVIL }); return res.end('evil'); }
      if (req.url === '/rand') { res.writeHead(200, { 'content-length': RAND.length }); return res.end(RAND); }
      if (req.url === '/ascii') { res.writeHead(200, { 'content-length': ASCII.length }); return res.end(ASCII); }
      if (req.url === '/sse') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: one-app1\n\n'); sse = res; return; }
      res.end('ok');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, sseSend: (t) => sse?.write(t), close: () => { server.closeAllConnections(); server.close(); } };
}

const x = (p) => `http://127.0.0.1:${p}`;
const detail = (app) => app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : null;');
const pick = (app, needle) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)})); if (!e) return false; e.click(); return true;`);
const invoke = (app, tries) => app.asyncScript(`
  const done = arguments[arguments.length - 1];
  const I = window.__TAURI_INTERNALS__;
  Promise.all(${JSON.stringify(tries)}.map(([c, a]) => I.invoke(c, a).then((v) => ['ok', JSON.stringify(v)], (e) => ['err', String(e)]))).then(done);`);

function raw(port, text) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(text));
    setTimeout(() => k.destroy(), 5000);
  });
}

test('X1·X2: 줄을 고르면 헤더·본문, 잘못된 id 인자는 거절, 없는 id는 null, 거절 줄은 "상세 없음"', async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    assert.equal((await curl(['-x', x(port), '-H', 'X-Mark: x1', `http://127.0.0.1:${d.port}/x1`])).code, '200');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/x1')), 5000, '/x1 줄');
    assert.equal(await pick(app, '/x1'), true);
    await waitFor(async () => { const t = await detail(app); return t?.includes('X-Mark') && t.includes('x1') && t.includes('body-mark-x1'); }, 5000, '[data-detail]에 X-Mark: x1과 본문');

    const bad = await invoke(app, [['flow_detail', { id: -1 }], ['flow_detail', { id: '1' }], ['flow_detail', { id: 1.5 }], ['flow_detail', { id: null }], ['flow_detail', {}], ['flow_detail', { id: [1] }]]);
    assert.deepEqual(bad.map(([s]) => s), ['err', 'err', 'err', 'err', 'err', 'err'], `잘못된 인자 거절: ${JSON.stringify(bad)}`);
    const [[s1, v1]] = await invoke(app, [['flow_detail', { id: 999999 }]]);
    assert.deepEqual([s1, v1], ['ok', 'null'], '없는 id는 null');
    assert.ok((await app.state()).includes('켜짐'), '잘못된 인자 뒤에도 켜짐');

    assert.equal((await raw(port, 'GET /nope HTTP/1.1\r\nHost: a\r\n\r\n')).startsWith('HTTP/1.1 400'), true, 'origin-form 400');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/nope')), 5000, '/nope 줄');
    assert.equal(await pick(app, '/nope'), true);
    await waitFor(async () => (await detail(app))?.includes('상세 없음'), 5000, '거절 줄은 "상세 없음"');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('X3·X9: 표식 헤더는 글자로만, 1MiB 임의 바이트는 16진으로 빨리, 글자 본문은 앞 64KiB 먼저 + 더 보기', async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    for (const p of ['/evil', '/rand', '/ascii']) assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}${p}`])).code, '200');
    await waitFor(async () => { const r = await app.rows(); return ['/evil', '/rand', '/ascii'].every((p) => r.some((t) => t.includes(p))); }, 5000, '세 줄');

    assert.equal(await pick(app, '/evil'), true);
    await waitFor(async () => (await detail(app))?.includes('<img src=x onerror='), 5000, '표식이 글자로 보임');
    await sleep(500);
    assert.equal(await app.script('const e = document.querySelector("[data-detail]"); return e ? e.querySelectorAll("img,svg,script,iframe,a[href]").length : -1;'), 0, '실행 요소 0');
    const [[ps, pv]] = await invoke(app, [['paused', {}]]);
    assert.deepEqual([ps, pv], ['ok', 'false'], '표식이 실행되지 않음');

    const t0 = Date.now();
    assert.equal(await pick(app, '/rand'), true);
    await waitFor(async () => (await app.script('const b = document.querySelector(\'[data-detail-body="resp"]\'); return b ? b.dataset.mode : null;')) === 'hex', 3000, '임의 바이트는 16진');
    assert.equal(Date.now() - t0 < 3000, true, '3초 안에 그려짐');

    assert.equal(await pick(app, '/ascii'), true);
    await waitFor(async () => (await app.script('const b = document.querySelector(\'[data-detail-body="resp"]\'); return b ? b.dataset.mode : null;')) === 'text', 3000, '글자 본문은 글자로');
    const len = await app.script('return document.querySelector(\'[data-detail-body="resp"]\').textContent.length;');
    assert.equal(len <= 65536 + 64, true, `처음에는 앞 64KiB만: ${len}`);
    assert.equal((await detail(app)).includes('END-MARK-APP1-XX'), false, '끝 표식은 아직 안 보임');
    assert.equal(await app.script('const b = document.querySelector(\'button[data-action="more"]\'); if (!b) return false; b.click(); return true;'), true, '더 보기 버튼');
    await waitFor(async () => (await detail(app))?.includes('END-MARK-APP1-XX'), 5000, '더 보기 뒤 끝 표식');
  } finally {
    try { d.close(); } finally { await app.close(); }
  }
});

test('X21·Z17: 열린 SSE의 상세는 새로 온 몫을 2초 안에 다시 받는다', async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const c = await import('node:child_process');
  let sse;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    sse = c.spawn('curl.exe', ['-s', '-N', '-m', '20', '-x', x(port), `http://127.0.0.1:${d.port}/sse`], { stdio: 'ignore' });
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/sse')), 5000, '/sse 줄');
    assert.equal(await pick(app, '/sse'), true);
    await waitFor(async () => (await detail(app))?.includes('one-app1'), 5000, '첫 몫');
    d.sseSend('data: two-app1\n\n');
    await waitFor(async () => (await detail(app))?.includes('two-app1'), 2500, '새 몫을 2.5초 안에 다시 받음');
  } finally {
    try { sse?.kill(); d.close(); } finally { await app.close(); }
  }
});
