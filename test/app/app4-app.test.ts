// [APP-4] 실제 앱(이번 빌드 sumun.exe): 코어가 지운 줄을 창에서도 지움(X16, Z14). 오탐 Y11. 10,000줄 그리기(X19)는 회귀 파일 app4-regression.test.ts.
// 코어는 오래된 줄부터 지우고 id는 1씩 늘어난다 — 창은 상태 문구의 "지운 기록 N건"으로 id ≤ N을 지운다(설계, progress.md APP-4 계획).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl } from '../core/_app.mjs';

const MIB = Buffer.alloc(1024 * 1024, 121);

async function dest() {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url.startsWith('/big')) { res.writeHead(200, { 'content-length': MIB.length }); return res.end(MIB); }
      res.end('ok');
    });
  });
  server.keepAliveTimeout = 1;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

// 프록시에 원시 요청을 동시에 conc개씩(프록시가 응답 뒤 먼저 닫는다)
function sendMany(port, dport, from, count, conc = 32, body = null) {
  let next = from;
  const end = from + count;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('data', () => {});
    k.on('error', () => res());
    k.on('end', () => { k.destroy(); res(); });
    k.on('close', () => res());
    k.on('connect', () => {
      const path = body ? `/big-${i}` : `/r-${i}`;
      const head = `${body ? 'POST' : 'GET'} http://127.0.0.1:${dport}${path} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n${body ? `Content-Length: ${body.length}\r\n` : ''}\r\n`;
      k.write(head);
      if (body) k.write(body);
    });
  });
  const worker = async () => { while (next < end) await one(next++); };
  return Promise.all(Array.from({ length: conc }, worker));
}

const evictedOf = (s) => Number(/ · 지운 기록 (\d+)건/.exec(s ?? '')?.[1] ?? 0);
const sortedIds = (app) => app.script('return [...document.querySelectorAll("[data-flow]")].map((e) => Number(e.dataset.flow)).sort((a, b) => a - b);');
const coreIds = (app) => app.asyncScript(`const done = arguments[arguments.length - 1];
  (async () => { const out = []; let after = 0;
    for (;;) { const fs = await window.__TAURI_INTERNALS__.invoke('flows_since', { after });
      for (const f of fs) { out.push(f.id); if (f.rev > after) after = f.rev; }
      if (fs.length < 500) break; }
    return [...new Set(out)].sort((a, b) => a - b); })().then(done, (e) => done('err:' + e));`);
const detail = (app) => app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : null;');
const pick = (app, needle) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(needle)})); if (!e) return false; e.click(); return true;`);

test('X16·Z14: 코어가 크기 상한으로 지운 줄은 창에서도 곧 사라지고(창 id = 코어 id), 고르고 있던 지운 줄은 "상세 없음(오래돼서 지움)", 남은 줄 상세는 열림', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const d = await dest();
  const proxy = `http://127.0.0.1:${port}`;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    // 기준선: 줄 하나가 창에 보이기까지
    const t0 = Date.now();
    await curl(['-x', proxy, `http://127.0.0.1:${d.port}/first-mark`]);
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/first-mark')), 5000, '첫 줄');
    const base = Date.now() - t0;
    assert.equal(await pick(app, '/first-mark'), true);
    await waitFor(async () => (await detail(app))?.includes('/first-mark'), 5000, '첫 줄 상세');
    assert.equal((await detail(app)).includes('상세 없음'), false, '긍정 전제: 지우기 전에는 상세가 있음');

    // 요청 1MiB + 응답 1MiB 300건 → 256MiB를 넘어 오래된 줄부터 지워짐
    await sendMany(port, d.port, 0, 300, 4, MIB);
    await waitFor(async () => evictedOf(await app.state()) > 1, 10000, '긍정 전제: 코어가 지운 기록이 있음');
    const traffic = Date.now();
    await waitFor(async () => {
      const [w, c] = [await sortedIds(app), await coreIds(app)];
      return Array.isArray(c) && c.length > 50 && JSON.stringify(w) === JSON.stringify(c);
    }, 1000 + base + 1000, '창 id 집합 = 코어 id 집합');
    const lag = Date.now() - traffic;
    assert.equal((await app.rows()).some((t) => t.includes('/first-mark')), false, '지운 /first-mark 줄 없음');
    await waitFor(async () => (await detail(app))?.includes('상세 없음(오래돼서 지움)'), 2000, '고르고 있던 지운 줄 → "상세 없음(오래돼서 지움)"');
    assert.ok(lag <= base + 1000, `지운 뒤 창이 맞기까지 ${lag}ms ≤ 기준선 ${base}ms + 1,000ms`);

    // 남은 줄 상세는 열림
    const ids = await sortedIds(app);
    const last = ids.at(-1);
    await app.script(`document.querySelector('[data-flow="${last}"]').click(); return true;`);
    await waitFor(async () => (await app.script('return document.querySelector("[data-detail-body]") != null')) === true, 5000, '남은 줄 상세 본문');
    assert.equal((await detail(app)).includes('오래돼서 지움'), false);
    // Y11: 상태 글자·멈춤 버튼 그대로
    assert.equal((await app.state()).includes('켜짐'), true);
    assert.equal(await app.script('return document.querySelector(\'button[data-action="pause"]\').textContent'), '기록 멈춤');
  } finally {
    d.close();
    await app.close();
  }
});
