// [NET-6b] 회귀(제품 코드는 NET-6에 있음 — 구현 전에도 통과해야 정상, red 대상 아님 O9): 앱에 연결 줄 1만 개 넘게 넣었을 때의 화면.
// 사례 docs/ai/net6-cases.md V6·V10·V13·V26. 앱 하나를 띄워 차례로 본다(R2 → R4). 시험 주소는 TEST-NET(192.0.2.x)만.
// V5·V11 앱 부분(긴 이름 폭주)은 새 동작 net6b-flood.test.ts(실측 e73c1c8 — 구현 전 긴 작업 92~164ms).
// 기대 바꾼 것(progress.md [NET-6b] 계획 — O93): V6 기준선 실행 대신 넣은 이벤트로 계산한 결정적 셈(O43), V10 반대 방향은 정적 검사,
//   V26 크기 변화 반영은 1초 대신 2초(병렬 실행 — O43).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, waitFor, sleep, curl } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, dest, pipeName, proc, IMG } from './_net4d.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
// i번째 연결(192.0.2.(1+i%200), 원본 포트 20000+i/200). id 12 열림·10 보냄
const kn = (id, pid, i, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(`192.0.2.${1 + (i % 200)}`), saddr: ip4('192.0.2.250'), dport: be16(80), sport: be16(20000 + Math.floor(i / 200)) } });
const dns = (pid, name, addr) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: `${addr};` } });
const PID = 7100;
const FLOOD = 10050;
const EVICT_TEXT = ' · 지운 기록 9999건';
const x = (port) => `http://127.0.0.1:${port}`;

let d, app, m, col;
const netState = async () => String((await m.ev('document.querySelector("[data-net-state]")?.textContent ?? null')) ?? '');
const connCount = async () => Number(await m.ev('document.querySelectorAll("[data-conn]").length'));
const mainRows = async () => { const r = await m.ev('[...document.querySelectorAll("[data-flow]")].map((e) => e.textContent)'); return Array.isArray(r) ? r : []; };
// 창 안에서 after부터 끝까지 이어 받는다
const drainInWindow = (after0 = 0) => m.ev(`(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  let after = ${after0}, last = null, sentAll1 = true; const ids = new Set();
  for (let k = 0; k < 2000; k++) {
    const p = await inv('conns_since', { q: { after } });
    last = p;
    if (!p.rows.length) break;
    for (const r of p.rows) { ids.add(r.id); if (r.sent !== '1') sentAll1 = false; if (r.rev > after) after = r.rev; }
  }
  return { n: ids.size, after, sentAll1, evicted: last?.evicted, dropped: last?.dropped, lost: last?.lost };
})()`, 180000);

before(async () => {
  d = await dest();
  const pipe = pipeName('n6bl');
  app = await launch(appExe(), { pipe });
  m = await app.page('main');
  await waitFor(async () => String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('켜짐'), 20000, 'main 켜짐');
  // 긴 작업·DOM 변경을 센다(V26). 되는지는 시험 안에서 긍정 전제로 본다
  await m.ev(`(() => { window.__lt = { n50: 0, ok: PerformanceObserver.supportedEntryTypes.includes('longtask') };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 50) window.__lt.n50++; }).observe({ type: 'longtask' });
    window.__mut = 0; new MutationObserver((r) => { window.__mut += r.length; }).observe(document.querySelector('[data-net]'), { subtree: true, childList: true, characterData: true, attributes: true });
    return true; })()`);
  for (let i = 0; i < 5; i++) {
    const r = await curl(['-x', x(app.port), '-H', `Cookie: sid=n6bmark${i}`, '--data-binary', `b${i}`, `http://127.0.0.1:${d.port}/n6b-${i}`]);
    assert.equal(r.code, '200', `평문 POST ${i}: ${r.code}`);
  }
  await waitFor(async () => (await mainRows()).length === 5, 10000, 'HTTP 줄 5개');
  col = await replay(collectorExe(), pipe, (write) => {
    write(proc(PID, IMG('r.exe')));
    write(dns(PID, EVICT_TEXT, '192.0.2.1'));
    for (let i = 0; i < FLOOD; i++) write(kn(12, PID, i, 0));
    for (let k = 0; k < 5; k++) write({ provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4, data: { PID: 'x' } });
  });
  await waitFor(async () => { const s = await netState(); return s.includes('지운 줄 50') && s.includes('버린 5'); }, 120000, '지운 줄 50·버린 5');
  await waitFor(async () => (await connCount()) === 10000, 120000, '창의 연결 줄 1만 개');
});

after(async () => {
  try { d?.close(); } finally { try { if (col) await col.close(); } finally { if (app) await app.close(); } }
});

test('R2 V10·V13: 연결 1만 줄·지운 수 글자 이름이 있어도 HTTP 5줄 그대로·상세 열림, 두 화면은 지운 수를 다른 곳에서 읽음', async () => {
  const peers = await m.ev(`[...document.querySelectorAll('[data-conn]')].filter((e) => e.dataset.peer.includes(${JSON.stringify(EVICT_TEXT.trim())})).length`);
  assert.equal(peers > 0, true, `긍정 전제: 지운 수 글자 이름 줄이 있음(${peers})`);
  assert.equal(await connCount() <= 10000, true, '창의 연결 줄 ≤ 1만');
  const rows = await mainRows();
  assert.equal(rows.length, 5, `HTTP 줄 5개 그대로: ${rows.length}`);
  assert.equal(await m.ev('(() => { document.querySelector("[data-flow]").click(); return true; })()'), true);
  await waitFor(async () => /n6bmark\d/.test(String(await m.ev('document.querySelector("[data-detail]").textContent'))), 5000, 'HTTP 상세(쿠키)');
  // 반대 방향(HTTP 지운 기록이 연결 줄을 지우지 않음)은 정적으로: main.js는 proxy_state 글자에서, net.js는 conns_since의 evicted 숫자에서 읽는다
  const main = readFileSync(path.join(ROOT, 'ui/main.js'), 'utf8');
  const net = readFileSync(path.join(ROOT, 'ui/net.js'), 'utf8');
  assert.match(main, /dropEvicted\(st\)/, 'main.js는 proxy_state 글자(st)로 지움');
  assert.equal(/지운 기록/.test(net), false, 'net.js는 "지운 기록" 글자를 읽지 않음');
  assert.match(net, /dropEvicted\(Number\(p\.evicted\)/, 'net.js는 conns_since의 evicted 숫자로 지움');
  assert.equal(/\[data-conn\]|net-list/.test(main), false, 'main.js는 연결 목록을 건드리지 않음');
});

test('R3 V6: conns_since를 마구 부르는 동안 이벤트 1만 개 — proxy_state·collector_state 1초 안, 셈은 넣은 대로', async () => {
  const start = await drainInWindow(0);
  assert.equal(`${start.n}/${start.evicted}/${start.dropped}/${start.lost}`, '10000/50/5/0', `긍정 전제: 시작 셈: ${JSON.stringify(start)}`);
  // 창의 마지막 rev부터 겹침 4개로 5ms마다 부른다(실측 e73c1c8 — 5초 약 730번). 이벤트가 들어오면 응답이 커진다
  const hammer = m.ev(`(async () => {
    const inv = window.__TAURI_INTERNALS__.invoke;
    const end = performance.now() + 5000;
    let calls = 0, inflight = 0; const worst = { proxy: 0, col: 0 };
    const fire = async () => { inflight++; try { await inv('conns_since', { q: { after: ${start.after} } }); calls++; } finally { inflight--; } };
    const sample = (async () => {
      while (performance.now() < end) {
        let t = performance.now(); await inv('proxy_state'); worst.proxy = Math.max(worst.proxy, performance.now() - t);
        t = performance.now(); await inv('collector_state'); worst.col = Math.max(worst.col, performance.now() - t);
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
    while (performance.now() < end) {
      if (inflight < 4) fire();
      await new Promise((r) => setTimeout(r, 5));
    }
    await sample;
    while (inflight) await new Promise((r) => setTimeout(r, 20));
    return { calls, worst };
  })()`, 120000);
  // 부르는 동안 이미 있는 줄 1만 개(id 51~10050 = i 50~10049)에 보냄 1바이트씩
  await sleep(300);
  const more = [];
  for (let i = 50; i < FLOOD; i++) more.push(kn(10, PID, i, 1));
  col.add(more);
  const h = await hammer;
  assert.equal(h?.calls >= 200, true, `긍정 전제: 충분히 많이 부름: ${JSON.stringify(h)}`);
  assert.equal(h.worst.proxy < 1000 && h.worst.col < 1000, true, `다른 명령 1초 안: ${JSON.stringify(h)}`);
  await waitFor(async () => Number(await m.ev('document.querySelectorAll(\'[data-conn][data-sent="1"]\').length')) === 10000, 60000, '창의 1만 줄 모두 보냄 1');
  const r = await drainInWindow(0);
  assert.equal(`${r.n}/${r.evicted}/${r.dropped}/${r.lost}/${r.sentAll1}`, '10000/50/5/0/true', `셈은 넣은 대로(줄 1만·지운 50·버린 5·놓친 0·모두 보냄 1): ${JSON.stringify(r)}`);
});

test('R4 V26: 바뀐 것이 없으면 응답 1KiB 이하·DOM 변경 0·60초 긴 작업(>50ms) 0, 크기 변화는 2초 안에 보임', async () => {
  await sleep(2000);
  const r = await drainInWindow(0);
  const idle = await m.ev(`(async () => new Blob([JSON.stringify(await window.__TAURI_INTERNALS__.invoke('conns_since', { q: { after: ${r.after} } }))]).size)()`);
  assert.equal(idle <= 1024, true, `바뀐 것 없는 응답 ${idle} 바이트`);
  const lt = await m.ev('window.__lt');
  assert.equal(lt?.ok, true, `긍정 전제: 긴 작업을 셀 수 있음: ${JSON.stringify(lt)}`);
  await m.ev('(() => { window.__mut = 0; window.__lt.n50 = 0; return true; })()');
  await sleep(60000);
  const mut = await m.ev('window.__mut');
  const n50 = await m.ev('window.__lt.n50');
  assert.equal(mut, 0, `60초 동안 연결 칸 DOM 변경 0: ${mut}`);
  assert.equal(n50, 0, `60초 동안 긴 작업(>50ms) 0: ${n50}`);
  // 긍정 전제: 줄 하나의 크기가 바뀌면 화면에 보이고 DOM 변경이 잡힌다
  col.add([kn(10, PID, FLOOD - 1, 1)]);
  await waitFor(async () => (await m.ev(`document.querySelector('[data-conn="${FLOOD}"]')?.dataset.sent ?? null`)) === '2', 2000, `id ${FLOOD} 보냄 2`);
  assert.equal(await m.ev('window.__mut') > 0, true, '긍정 전제: DOM 변경을 셈');
});
