// [SEC-5] [::1] 같은 포트 차지 — 새 동작(구현 전에는 실패해야 정상). 사례·결정: docs/ai/sec5-cases.md(V1~V14, F1~F11, 사용자 결정 A·B·나머지)
//   프록시·대시보드는 127.0.0.1:P와 [::1]:P를 함께 연다. ::1로 온 연결도 같은 HTTP 서버가 처리한다(평문·CONNECT·Host 검사).
//   ::1이 차 있으면 시작을 거절하고 먼저 연 127도 닫는다(V1). 문구에 막힌 주소(Q5). IPv6 전용 와일드카드 선점도 거절(Q1). [::]는 자기 자신(Q7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createStore } from '../../src/store/store.ts';
import { attachStore } from '../../src/store/attach.ts';
import { startProxy } from '../../src/proxy/server.ts';
import { startDashboard } from '../../src/dashboard/server.ts';
import * as L from '../../src/net/loopback.ts';

const LB = L as any;

const connects = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, host, () => (s.destroy(), resolve(true)));
    s.on('error', () => resolve(false));
    s.setTimeout(1000, () => (s.destroy(), resolve(false)));
  });

// 다른 프로그램처럼 같은 포트를 열어 본다: 'LISTENING' 또는 오류 코드
const squat = (port: number, host: string) =>
  new Promise<string>((resolve) => {
    const s = net.createServer();
    s.once('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'ERR'));
    s.listen(port, host, () => s.close(() => resolve('LISTENING')));
  });

// 같은 포트를 잡고 있는 다른 프로그램(끝나면 close)
async function holder(port: number, opts: net.ListenOptions) {
  const s = net.createServer((c) => c.destroy());
  await new Promise<void>((r, j) => (s.once('error', j), s.listen({ port, ...opts }, () => r())));
  return { close: () => new Promise<void>((r) => s.close(() => r())) };
}

// 임시 포트 범위(49152~) 밖에서 127.0.0.1·::1 모두 빈 번호
async function freePort() {
  for (;;) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    if ((await squat(p, '127.0.0.1')) === 'LISTENING' && (await squat(p, '::1')) === 'LISTENING' && (await squat(p + 1, '127.0.0.1')) === 'LISTENING' && (await squat(p + 1, '::1')) === 'LISTENING') return p;
  }
}

// host 주소로 연결해 원문을 보내고 응답 원문을 받는다
function rawVia(host: string, port: number, text: string, ms = 3000) {
  return new Promise<string>((resolve) => {
    const s = net.connect(port, host, () => s.write(text));
    let buf = '';
    const done = () => (s.destroy(), resolve(buf));
    s.on('data', (c) => ((buf += c), /\r\n\r\n/.test(buf) && (/^HTTP\/1\.1 200 Connection/.test(buf) || /content-length: (\d+)/i.test(buf) && buf.length >= buf.indexOf('\r\n\r\n') + 4 + Number(buf.match(/content-length: (\d+)/i)![1])) && done()));
    s.on('close', done);
    s.on('error', done);
    s.setTimeout(ms, done);
  });
}

async function upstream() {
  const server = http.createServer((q, res) => (q.resume(), q.on('end', () => res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '2' }).end('UP'))));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as net.AddressInfo).port, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) };
}

test('SEC-5 분류: ipv6Unavailable은 "주소 없음"(EADDRNOTAVAIL·EAFNOSUPPORT)만 true — EACCES·EADDRINUSE는 false(결정 A, V2)', () => {
  assert.equal(LB.ipv6Unavailable('EADDRNOTAVAIL'), true);
  assert.equal(LB.ipv6Unavailable('EAFNOSUPPORT'), true);
  for (const c of ['EACCES', 'EADDRINUSE', 'EPERM', undefined, '']) assert.equal(LB.ipv6Unavailable(c), false, String(c));
});

test('SEC-5 프록시: 127.0.0.1과 [::1]의 같은 포트에 열리고, ::1로 온 평문·CONNECT도 같은 처리기가 받는다, 남은 [::1]을 못 연다', async () => {
  const up = await upstream();
  const proxy: any = await startProxy({ port: 0, tunnel: true });
  try {
    assert.equal(await connects('127.0.0.1', proxy.port), true, '긍정 전제');
    assert.equal(await connects('::1', proxy.port), true, '[::1] 같은 포트');
    assert.equal(proxy.ipv6, true);
    assert.equal(await squat(proxy.port, '::1'), 'EADDRINUSE');
    const plain = await rawVia('::1', proxy.port, `GET http://127.0.0.1:${up.port}/x HTTP/1.1\r\nHost: 127.0.0.1:${up.port}\r\nConnection: close\r\n\r\n`);
    assert.match(plain, /^HTTP\/1\.1 200 /, `::1로 온 평문: ${plain.split('\r\n')[0]}`);
    assert.match(plain, /via: 1\.1 sumun/i, '같은 처리기(Via)');
    const tunnel = await rawVia('::1', proxy.port, `CONNECT 127.0.0.1:${up.port} HTTP/1.1\r\nHost: 127.0.0.1:${up.port}\r\n\r\n`);
    assert.match(tunnel, /^HTTP\/1\.1 200 Connection Established/, `::1로 온 CONNECT: ${tunnel.split('\r\n')[0]}`);
  } finally {
    await proxy.close();
    await up.close();
  }
  assert.equal(await connects('::1', proxy.port), false, 'close 뒤 [::1]도 닫힘');
  assert.equal(await connects('127.0.0.1', proxy.port), false);
});

test('SEC-5 대시보드: [::1] 같은 포트에도 열리고, ::1로 와도 Host localhost는 200·Host [::1]은 403, close 뒤 둘 다 닫힘', async () => {
  const d: any = await startDashboard({ store: createStore(), port: 0 });
  try {
    assert.equal(await connects('::1', d.port), true);
    assert.equal(d.ipv6, true);
    assert.equal(await squat(d.port, '::1'), 'EADDRINUSE');
    const ok = await rawVia('::1', d.port, `GET / HTTP/1.1\r\nHost: localhost:${d.port}\r\nConnection: close\r\n\r\n`);
    assert.match(ok, /^HTTP\/1\.1 200 /, ok.split('\r\n')[0]);
    const v6 = await rawVia('::1', d.port, `GET / HTTP/1.1\r\nHost: [::1]:${d.port}\r\nConnection: close\r\n\r\n`);
    assert.match(v6, /^HTTP\/1\.1 403 /, `Host [::1]은 허용 목록 밖(Q6): ${v6.split('\r\n')[0]}`);
  } finally {
    await d.close();
  }
  assert.equal(await connects('::1', d.port), false);
  assert.equal(await connects('127.0.0.1', d.port), false);
});

test('SEC-5 선점: [::1]:P가 차 있으면 프록시·대시보드 모두 시작 거절(EADDRINUSE, 문구에 [::1]:P), 127.0.0.1:P를 남기지 않는다(V1, Q5)', async () => {
  for (const which of ['proxy', 'dashboard']) {
    const P = await freePort();
    const h = await holder(P, { host: '::1' });
    try {
      const start = which === 'proxy' ? startProxy({ port: P }) : startDashboard({ store: createStore(), port: P });
      const err: any = await start.then(async (s: any) => (await s.close(), undefined), (e) => e);
      assert.ok(err, `${which}: 시작하지 않아야 함`);
      assert.equal(err.code, 'EADDRINUSE', which);
      assert.ok(String(err.message).includes(`[::1]:${P}`), `${which} 문구: ${err.message}`);
      assert.equal(await connects('127.0.0.1', P), false, `${which}: 127.0.0.1:P가 남지 않음`);
    } finally {
      await h.close();
    }
  }
});

test('SEC-5 선점: IPv6 전용 와일드카드 [::]:P가 있으면 프록시도 시작 거절(Q1 — ::1 접속 검사)', async () => {
  const P = await freePort();
  const h = await holder(P, { host: '::', ipv6Only: true });
  try {
    assert.equal(await connects('127.0.0.1', P), false, '긍정 전제: 127.0.0.1로는 응답하지 않는 리스너');
    const err: any = await startProxy({ port: P }).then(async (s) => (await s.close(), undefined), (e) => e);
    assert.ok(err, '시작하지 않아야 함');
    assert.equal(err.code, 'EADDRINUSE');
    assert.ok(String(err.message).includes(`[::1]:${P}`), err.message);
  } finally {
    await h.close();
  }
});

test('SEC-5 listenLoopback: port 0은 두 주소에 같은 번호, ::1 실패면 127을 닫고 주소가 붙은 오류(V1, V3)', async () => {
  const s1 = http.createServer();
  const a: any = await LB.listenLoopback(s1, 0);
  try {
    assert.equal(a.ipv6, true);
    assert.equal(await connects('127.0.0.1', a.port), true);
    assert.equal(await connects('::1', a.port), true);
  } finally {
    await a.close();
    await new Promise<void>((r) => s1.close(() => r()));
  }
  const P = await freePort();
  const h = await holder(P, { host: '::1' });
  const s2 = http.createServer();
  try {
    const err: any = await LB.listenLoopback(s2, P).then(() => undefined, (e: any) => e);
    assert.ok(err, '::1이 차 있으면 실패');
    assert.equal(err.code, 'EADDRINUSE');
    assert.equal(err.address, `[::1]:${P}`);
    assert.equal(s2.listening, false, '127.0.0.1을 닫았다');
    assert.equal(await connects('127.0.0.1', P), false);
  } finally {
    await h.close();
    if (s2.listening) await new Promise<void>((r) => s2.close(() => r()));
  }
});

test('SEC-5 루프: http://[::]:<프록시 포트>/ 평문은 자기 자신 — 508, 기록 하나(Q7, V8)', async () => {
  const store = createStore();
  const proxy = await startProxy({ port: 0, ...attachStore(store) });
  try {
    const r = await rawVia('127.0.0.1', proxy.port, `GET http://[::]:${proxy.port}/loop HTTP/1.1\r\nHost: [::]:${proxy.port}\r\nConnection: close\r\n\r\n`);
    assert.match(r, /^HTTP\/1\.1 508 /, r.split('\r\n')[0]);
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(store.list().filter((s: any) => String(s.url).includes('/loop')).length, 1, '되돌아온 두 번째 기록이 없다');
  } finally {
    await proxy.close();
  }
});

test('SEC-5 실행: npm start는 두 주소에 열고, [::1]:P가 차 있으면 막힌 주소를 문구에 넣고 끝난다', async () => {
  const P = await freePort();
  const run = (port: number) => {
    const child = spawn(process.execPath, ['src/index.ts', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (c) => (out += c));
    child.stderr.setEncoding('utf8').on('data', (c) => (out += c));
    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    return { child, exited, out: () => out };
  };
  const a = run(P);
  try {
    const end = Date.now() + 10000;
    while (!a.out().includes('프록시를 시작했습니다') && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    assert.match(a.out(), /프록시를 시작했습니다/, '긍정 전제: 시작 줄');
    const D = Number(a.out().match(/127\.0\.0\.1:(\d+)\/#t=/)?.[1]);
    assert.ok(D > 0, '대시보드 포트');
    for (const port of [P, D]) assert.equal(await connects('::1', port), true, `[::1]:${port}`);
  } finally {
    a.child.kill();
    await a.exited;
  }
  const Q = await freePort();
  const h = await holder(Q, { host: '::1' });
  const b = run(Q);
  try {
    const code = await Promise.race([b.exited, new Promise<string>((r) => setTimeout(() => r('timeout'), 8000))]);
    assert.notEqual(code, 'timeout', `시작하지 않고 끝나야 함: ${b.out()}`);
    assert.notEqual(code, 0);
    assert.ok(b.out().includes(`[::1]:${Q}`), `문구에 막힌 주소: ${b.out()}`);
  } finally {
    b.child.kill();
    await h.close();
  }
});
