// [INFRA-28] 회귀(구현 전에도 통과해야 정상, O9): X19의 "tick 하나의 일이 작다"를 시간이 아니라 결정적 지표로 본다(O43).
// 창은 tick마다 최대 500줄을 받아 붙이고, 10,000줄을 넘으면 오래된 줄을 지운다(ui/main.js trimRows).
// 그래서 MutationObserver 콜백 한 번이 받은 추가+삭제 노드 수는 CPU 부하와 상관없이 1,000 이하여야 한다.
// 한계: tick 안에서 1만 줄을 훑는 스크립트(O(n))는 이 지표로 잡지 못한다 — X19의 긴 작업 안전망이 멈춤 수준만 본다.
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

// 돌려주는 값 = 프록시에 연결돼 요청을 쓴 수(연결 실패는 코어 기록이 될 수 없다 — INFRA-41)
async function sendMany(port, dport, count, conc = 32) {
  let next = 0;
  let wrote = 0;
  const one = (i) => new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    k.on('data', () => {});
    k.on('error', () => res());
    k.on('end', () => { k.destroy(); res(); });
    k.on('close', () => res());
    k.on('connect', () => { wrote++; k.write(`GET http://127.0.0.1:${dport}/b-${i} HTTP/1.1\r\nHost: 127.0.0.1:${dport}\r\n\r\n`); });
  });
  const worker = async () => { while (next < count) await one(next++); };
  await Promise.all(Array.from({ length: conc }, worker));
  return wrote;
}

const evictedOf = (s) => Number(/ · 지운 기록 (\d+)건/.exec(s ?? '')?.[1] ?? 0);

test('X19 대리 지표: 11,000줄을 받는 동안 #flows의 변경 묶음 하나는 추가+삭제 노드 1,000개 이하(코어도 지움)', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const d = await dest();
  const N = 11000;
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    await app.script(`window.__mb = { calls: 0, max: 0, added: 0 };
      new MutationObserver((ms) => { let n = 0; for (const m of ms) { n += m.addedNodes.length + m.removedNodes.length; window.__mb.added += m.addedNodes.length; }
        window.__mb.calls++; if (n > window.__mb.max) window.__mb.max = n; }).observe(document.getElementById('flows'), { childList: true });
      return true;`);
    const wrote = await sendMany(port, d.port, N);
    // 긍정 전제: 지우기가 500건 넘게 일어나야 시험이 뜻이 있다(연결 실패가 많으면 기다리지 않고 바로 실패)
    assert.ok(wrote >= N - 500, `긍정 전제: 프록시에 요청을 쓴 수 ${wrote} ≥ ${N - 500}`);
    const count = () => app.script('return document.getElementById("flows").childElementCount');
    await waitFor(async () => (await count()) >= 10000 && evictedOf(await app.state()) >= wrote - 10000, 120000, `${wrote}줄`);
    await sleep(600);
    const mb = await app.script('return window.__mb;');
    assert.ok(mb.calls > 0 && mb.added >= 10000, `긍정 전제: 변경을 관찰함(${JSON.stringify(mb)})`);
    assert.ok(evictedOf(await app.state()) >= wrote - 10000, `긍정 전제: 코어도 건수 상한으로 지움(쓴 수 ${wrote} − 10,000 이상)`);
    assert.ok(mb.max <= 1000, `변경 묶음 하나의 추가+삭제 노드 최대 ${mb.max} ≤ 1,000 (${JSON.stringify(mb)})`);
  } finally {
    d.close();
    await app.close();
  }
});
