// [CORE-4] 실제 앱(이번 빌드 sumun.exe)을 WebDriver로 켜고, 실제 DNS 이름 lvh.me(127.0.0.1로 풀림)가 막히고
// app.localhost가 루프백으로 가며, 창의 줄에 막힌 주소·실제 연결 주소가 글자로 보이는지 본다.
// 사례: docs/ai/core4-cases.md B1·B9·B14·B16·B18, 결정 L1·L7·L11.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl } from './_app.mjs';

test('B1·B9·L11: lvh.me는 403·목적지 연결 0·줄에 rebind와 127.0.0.1, app.localhost는 200·줄에 → 127.0.0.1:D', async () => {
  const exe = build();
  let connections = 0;
  const dest = net.createServer((k) => {
    connections++;
    k.on('error', () => {});
    k.on('data', () => k.end('HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\ndest-ok'));
  });
  await new Promise((r) => dest.listen(0, '127.0.0.1', r));
  const D = dest.address().port;
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    const lv = await dns.lookup('lvh.me').catch((e) => ({ address: e.code }));
    assert.equal(lv.address, '127.0.0.1', '전제: lvh.me가 127.0.0.1로 풀림(공개 DNS)');

    const rb = await curl(['-x', `http://127.0.0.1:${port}`, `http://lvh.me:${D}/rebind`]);
    assert.equal(rb.code, '403', `lvh.me 응답: ${rb.code} ${rb.body}`);
    assert.equal(connections, 0, '리바인딩 이름으로 목적지 연결 0');
    await waitFor(async () => (await app.rows()).some((t) => t.includes(`lvh.me:${D}/rebind`) && t.includes('rebind') && t.includes('127.0.0.1')), 5000, 'lvh.me 줄에 rebind와 막힌 주소');

    const dev = await curl(['-x', `http://127.0.0.1:${port}`, `http://app.localhost:${D}/dev`]);
    assert.equal(dev.code, '200', `app.localhost: ${dev.code} ${dev.body}`);
    assert.equal(dev.body, 'dest-ok');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/dev') && t.includes(`→ 127.0.0.1:${D}`)), 5000, `app.localhost 줄에 → 127.0.0.1:${D}`);
  } finally {
    // [INFRA-18] app.close가 실패해도 서버는 닫는다
    try { await app.close(); } finally { dest.close(); }
  }
});
