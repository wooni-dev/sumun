// [SEC-4] 회귀 — 구현 전에도 통과해야 정상(O9). 리바인딩 차단을 넣어도 바뀌면 안 되는 것(sec4-cases R12, Q11, F12)
//   루프 508과 대시보드 403이 먼저이고 문구가 그대로다(allowLocalNames를 줘도). localhost·127.0.0.1·공인 주소는 막지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import { startProxy } from '../../src/proxy/server.ts';
import { DASHBOARD_REFUSAL } from '../../src/tls/tunnel.ts';

type Addr = { address: string; family: number };
const fakeDns = async (h: string): Promise<Addr[]> => {
  const name = h.replace(/\.$/, '').toLowerCase();
  if (name === 'rebind.example') return [{ address: '127.0.0.1', family: 4 }];
  if (name === 'public.example') return [{ address: '203.0.113.7', family: 4 }];
  return [{ address: '127.0.0.1', family: 4 }];
};

function raw(port: number, text: string, ms = 3000) {
  return new Promise<string>((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    let buf = '';
    const done = () => (s.destroy(), resolve(buf));
    s.on('data', (c) => ((buf += c), buf.includes('\r\n\r\n') && /content-length: (\d+)/i.test(buf) && buf.length >= buf.indexOf('\r\n\r\n') + 4 + Number(buf.match(/content-length: (\d+)/i)![1]) && done()));
    s.on('close', done);
    s.on('error', done);
    s.setTimeout(ms, done);
  });
}

for (const allowLocalNames of [false, true]) {
  test(`SEC-4 회귀: allowLocalNames=${allowLocalNames}에서도 리바인딩 이름의 대시보드 포트는 대시보드 403 문구, 프록시 포트는 508`, async () => {
    const dashboardPort = 18000 + Math.floor(Math.random() * 1000);
    let dash = 0;
    const proxy = await startProxy({ port: 0, tunnel: true, lookup: fakeDns, dashboardPort, allowLocalNames, onDashboardRefused: () => dash++ } as any);
    try {
      const plain = await raw(proxy.port, `GET http://rebind.example:${dashboardPort}/ HTTP/1.1\r\nHost: rebind.example:${dashboardPort}\r\nConnection: close\r\n\r\n`);
      assert.match(plain, /^HTTP\/1\.1 403 /);
      assert.ok(plain.includes(DASHBOARD_REFUSAL), '대시보드 차단 문구');
      const tunnel = await raw(proxy.port, `CONNECT rebind.example:${dashboardPort} HTTP/1.1\r\nHost: rebind.example:${dashboardPort}\r\n\r\n`);
      assert.match(tunnel, /^HTTP\/1\.1 403 /);
      assert.ok(tunnel.includes(DASHBOARD_REFUSAL));
      assert.equal(dash, 2, '대시보드 안내 콜백 2번');
      const loop = await raw(proxy.port, `CONNECT rebind.example:${proxy.port} HTTP/1.1\r\nHost: rebind.example:${proxy.port}\r\n\r\n`);
      assert.match(loop, /^HTTP\/1\.1 508 /);
    } finally {
      await proxy.close();
    }
  });
}

test('SEC-4 회귀: localhost·127.0.0.1은 닿고, 공인 주소로 풀리는 이름의 CONNECT는 403이 아니다', async () => {
  const hits: string[] = [];
  const server = http.createServer((q, res) => (hits.push(String(q.url)), q.resume(), q.on('end', () => res.end('ok'))));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const U = (server.address() as net.AddressInfo).port;
  // 공인 주소(203.0.113.7)로 실제 연결하지 않게, 터널의 목적지 연결만 이 PC의 서버로 돌린다(검사는 lookup 결과로 한다)
  let connected: string | undefined;
  const connectUpstream = (o: { host: string; port: number; allowHalfOpen: boolean }) => ((connected = o.host), net.connect({ host: '127.0.0.1', port: U, allowHalfOpen: true }));
  const proxy = await startProxy({ port: 0, tunnel: true, lookup: fakeDns, connectUpstream } as any);
  try {
    for (const h of ['127.0.0.1', 'localhost']) assert.match(await raw(proxy.port, `GET http://${h}:${U}/${h} HTTP/1.1\r\nHost: ${h}:${U}\r\nConnection: close\r\n\r\n`), /^HTTP\/1\.1 200 /, h);
    assert.deepEqual(hits, ['/127.0.0.1', '/localhost']);
    const pub = await raw(proxy.port, `CONNECT public.example:443 HTTP/1.1\r\nHost: public.example:443\r\n\r\n`);
    assert.match(pub, /^HTTP\/1\.1 200 /, `공인 주소 터널: ${pub.split('\r\n')[0]}`);
    assert.equal(connected, '203.0.113.7', '검사한 주소로 연결');
  } finally {
    await proxy.close();
    await new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())));
  }
});