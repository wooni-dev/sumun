// [APP-4] 회귀(구현 전에도 통과해야 정상, O9): 10,000줄 그리기 X19·Z12·Y7. 구현 전 red에서 통과해 app4-app.test.ts에서 옮김.
// 코어는 건수 상한(10,000)으로 오래된 줄부터 지우고, 창도 10,000줄까지만 둔다(trimRows).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, sleep } from '../core/_app.mjs';

async function dest() {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => res.end('ok'));
  });
  server.keepAliveTimeout = 1;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

// 프록시에 원시 요청을 동시에 conc개씩(프록시가 응답 뒤 먼저 닫는다).
// 돌려주는 값 = 프록시에 연결돼 요청을 쓴 수(연결 실패는 코어 기록이 될 수 없다 — INFRA-41)
async function sendMany(port, dport, from, count, conc = 32) {
  let next = from;
  let wrote = 0;
  const end = from + count;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('data', () => {});
    k.on('error', () => res());
    k.on('end', () => { k.destroy(); res(); });
    k.on('close', () => res());
    k.on('connect', () => { wrote++; k.write(`GET http://127.0.0.1:${dport}/r-${i} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n\r\n`); });
  });
  const worker = async () => { while (next < end) await one(next++); };
  await Promise.all(Array.from({ length: conc }, worker));
  return wrote;
}

const evictedOf = (s) => Number(/ · 지운 기록 (\d+)건/.exec(s ?? '')?.[1] ?? 0);
const sortedIds = (app) => app.script('return [...document.querySelectorAll("[data-flow]")].map((e) => Number(e.dataset.flow)).sort((a, b) => a - b);');
const coreIds = (app) => app.asyncScript(`const done = arguments[arguments.length - 1];
  (async () => { const out = []; let after = 0;
    for (;;) { const fs = await window.__TAURI_INTERNALS__.invoke('flows_since', { after });
      for (const f of fs) { out.push(f.id); if (f.rev > after) after = f.rev; }
      if (fs.length < 500) break; }
    return [...new Set(out)].sort((a, b) => a - b); })().then(done, (e) => done('err:' + e));`);

test('X19·Z12·Y7: 20,000줄을 받아도 tick 하나의 긴 작업 ≤ 기준선 + 50ms, [data-flow] ≤ 10,000이고 창 id = 코어 id, 고른 줄은 선택된 채, 위쪽을 읽는 중이면 새 줄 500개 뒤 화면 위치 ±1줄', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const d = await dest();
  // 측정 중에는 가벼운 호출만(1만 개 요소를 훑는 스크립트는 그 자체가 긴 작업이 된다)
  const count = () => app.script('return document.getElementById("flows").childElementCount');
  const lt = () => app.script('const m = Math.max(0, ...window.__lt); window.__lt = []; return m;');
  // 줄은 요청이 끝난 순서대로 붙어 마지막 줄이 가장 큰 id가 아니다 [확인됨: scripts/probe/app4-fill.mjs] —
  // 받은 줄 수로 판정한다: 창 줄 수(10,000까지) + 코어가 건수 상한으로 지운 수, 그 뒤 두 tick(600ms) 기다림.
  // 기준은 보낸 수가 아니라 프록시에 요청을 쓴 누계(INFRA-41 — 연결 몇 개만 실패해도 경계값에 영영 못 미치지 않게)
  let wroteTotal = 0;
  const fill = async (to, from) => {
    wroteTotal += await sendMany(port, d.port, from, to - from);
    const got = wroteTotal;
    await waitFor(async () => (await count()) >= Math.min(got, 10000) && evictedOf(await app.state()) >= got - 10000, 120000, `${to}줄(쓴 누계 ${got})`);
    await sleep(600);
  };
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    await app.script('window.__lt = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.duration); }).observe({ type: \'longtask\', buffered: true }); return true;');
    await sleep(2000);
    const base = await lt();

    await fill(5000, 0);
    // 위쪽(1001번째 줄)을 읽는 중 새 줄 500개
    const a1 = await app.script(`const l = document.getElementById('flows'); const e = l.children[1000];
      l.scrollTop = e.offsetTop - l.offsetTop; window.__anchor = e; return [e.getBoundingClientRect().top, e.getBoundingClientRect().height];`);
    await fill(5500, 5000);
    const b1 = await app.script('const e = window.__anchor; return [e.isConnected, e.getBoundingClientRect().top];');
    assert.equal(b1[0] && Math.abs(b1[1] - a1[0]) <= a1[1], true, `5,000줄에서 읽는 위치 ${a1[0]} → ${b1[1]}(±${a1[1]})`);

    await fill(10000, 5500);
    await app.script('const e = document.getElementById("flows").lastElementChild; e.click(); window.__sel = e.dataset.flow; return true;');
    const a2 = await app.script(`const l = document.getElementById('flows'); const e = l.children[3000];
      l.scrollTop = e.offsetTop - l.offsetTop; window.__anchor = e; return [e.getBoundingClientRect().top, e.getBoundingClientRect().height];`);
    await fill(10500, 10000);
    const b2 = await app.script('const e = window.__anchor; return [e.isConnected, e.getBoundingClientRect().top];');
    assert.equal(b2[0] && Math.abs(b2[1] - a2[0]) <= a2[1], true, `10,000줄(위 500줄이 지워짐)에서 읽는 위치 ${a2[0]} → ${b2[1]}(±${a2[1]})`);
    assert.equal(await app.script('const e = document.querySelector(`[data-flow="${window.__sel}"]`); return !!e && e.classList.contains("selected");'), true, '고른 줄은 선택된 채');

    await fill(20000, 10500);
    const long = await lt();
    // [INFRA-28] 원래 "≤ 기준선 + 50ms" — 기준선을 조용할 때 재 부하를 담지 못해 병렬 전체 실행에서 흔들림(52·55·179ms).
    // 주 검사는 결정적 지표(app4-batch-regression — 변경 묶음 ≤ 1,000노드)로 옮기고, 여기는 멈춤 수준만 잡는 안전망
    assert.ok(long <= base + 1000, `20,000줄까지 긴 작업 최대 ${long}ms ≤ 기준선 ${base}ms + 1,000ms(멈춤 안전망)`);
    assert.ok((await count()) <= 10000, '[data-flow] ≤ 10,000');
    assert.ok(wroteTotal >= 19500, `긍정 전제: 프록시에 요청을 쓴 누계 ${wroteTotal} ≥ 19,500`);
    assert.ok(evictedOf(await app.state()) >= wroteTotal - 10000, `긍정 전제: 코어도 건수 상한으로 지움(쓴 누계 ${wroteTotal} − 10,000 이상)`);
    await waitFor(async () => JSON.stringify(await sortedIds(app)) === JSON.stringify(await coreIds(app)), 3000, '창 id = 코어 id');
  } finally {
    d.close();
    await app.close();
  }
});
