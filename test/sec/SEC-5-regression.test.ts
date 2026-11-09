// [SEC-5] 회귀 — 구현 전에도 통과해야 정상(O9). [::1]을 함께 열어도 바뀌면 안 되는 것
//   프록시 address()는 127.0.0.1(PRX-1), 127.0.0.1이 차 있으면 거절, 대시보드는 [::1]이 차 있으면 거절(U42), 127.0.0.1·Host localhost는 200
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import { createStore } from '../../src/store/store.ts';
import { startProxy } from '../../src/proxy/server.ts';
import { startDashboard } from '../../src/dashboard/server.ts';

async function holder(host: string) {
  const s = net.createServer((c) => c.destroy());
  await new Promise<void>((r) => s.listen(0, host, () => r()));
  return { port: (s.address() as net.AddressInfo).port, close: () => new Promise<void>((r) => s.close(() => r())) };
}

test('SEC-5 회귀: 프록시 address()는 127.0.0.1, 127.0.0.1:P가 차 있으면 EADDRINUSE', async () => {
  const p = await startProxy({ port: 0 });
  try {
    assert.equal(p.address().address, '127.0.0.1');
  } finally {
    await p.close();
  }
  const h = await holder('127.0.0.1');
  try {
    const err: any = await startProxy({ port: h.port }).then(async (s) => (await s.close(), undefined), (e) => e);
    assert.equal(err?.code, 'EADDRINUSE');
  } finally {
    await h.close();
  }
});

test('SEC-5 회귀: 대시보드는 [::1]:P가 차 있으면 EADDRINUSE, 127.0.0.1로 Host localhost는 200', async () => {
  const h = await holder('::1');
  try {
    const err: any = await startDashboard({ store: createStore(), port: h.port }).then(async (s) => (await s.close(), undefined), (e) => e);
    assert.equal(err?.code, 'EADDRINUSE');
  } finally {
    await h.close();
  }
  const d = await startDashboard({ store: createStore(), port: 0 });
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: d.port, path: '/', headers: { host: `localhost:${d.port}` }, agent: false }, (res) => (res.resume(), resolve(res.statusCode!)));
      r.on('error', reject);
      r.end();
    });
    assert.equal(status, 200);
  } finally {
    await d.close();
  }
});
