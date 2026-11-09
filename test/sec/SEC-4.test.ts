// [SEC-4] DNS 리바인딩 차단 — 새 동작(구현 전에는 실패해야 정상). 사례·결정: docs/ai/sec4-cases.md(R1~R15, F1~F14, 사용자 결정 A·B·C)
//   규칙: 요청 이름이 IP 표기·localhost·*.localhost가 아닌데 풀린 주소 중 하나라도 공인 유니캐스트가 아니면(루프백·사설·100.64/10·링크 로컬·
//   ULA·미지정·특수·이 PC 인터페이스 주소·IP가 아닌 글자) 거절. 예외 이름도 루프백이 아닌 주소면 거절. 옵션 allowLocalNames로 끔.
//   평문 403(기록 rejected 403, nosniff·no-store, 이름·주소 없는 고정 문구), CONNECT(불투명·복호화) 403. 루프 508·대시보드 403이 먼저(회귀 파일).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import dns from 'node:dns';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import * as T from '../../src/tls/tunnel.ts';
import { createStore } from '../../src/store/store.ts';
import { attachStore } from '../../src/store/attach.ts';
import { startProxy } from '../../src/proxy/server.ts';
import { loadOrCreateCA } from '../../src/ca/ca.ts';
import { parseArgs } from '../../src/cli.ts';

const X = T as any;
type Addr = { address: string; family: number };
const refused = (host: string, addresses: string[], own?: string[]) => X.rebindRefused(host, addresses, own);

const curl = (proxyPort: number, args: string[]) =>
  new Promise<{ status: number; body: string; headers: string }>((resolve) =>
    execFile('curl.exe', ['-s', '-m', '10', '-D', '-', '-x', `http://127.0.0.1:${proxyPort}`, '-w', '\n%{http_code}', ...args], { maxBuffer: 4 * 1024 * 1024 }, (_e, out) => {
      const i = out.lastIndexOf('\n');
      const all = out.slice(0, i);
      const split = all.indexOf('\r\n\r\n');
      resolve({ headers: split < 0 ? '' : all.slice(0, split), body: split < 0 ? all : all.slice(split + 4), status: Number(out.slice(i + 1)) });
    }),
  );

function connectLine(proxyPort: number, target: string) {
  return new Promise<string>((resolve) => {
    const s = net.connect(proxyPort, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = '';
    const done = () => (s.destroy(), resolve(buf));
    s.on('data', (c) => ((buf += c), buf.includes('\r\n\r\n') && done()));
    s.on('close', done);
    s.on('error', done);
    s.setTimeout(5000, done);
  });
}

async function plainUpstream() {
  const hits: string[] = [];
  const server = http.createServer((q, res) => (hits.push(String(q.url)), q.resume(), q.on('end', () => res.writeHead(200, { 'content-type': 'text/plain' }).end('LOCAL-SECRET'))));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as net.AddressInfo).port, hits, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) };
}

// 공격자가 바꿔 놓은 DNS. 나머지는 실제 해석
const fakeDns = async (h: string): Promise<Addr[]> => {
  const name = h.replace(/\.$/, '').toLowerCase();
  if (name === 'rebind.example') return [{ address: '127.0.0.1', family: 4 }];
  if (name === 'multi.example') return [{ address: '203.0.113.7', family: 4 }, { address: '127.0.0.1', family: 4 }];
  if (name === 'lan.example') return [{ address: '192.168.1.1', family: 4 }];
  if (name === 'scope.example') return [{ address: 'fe80::1%1', family: 6 }];
  return (await dns.promises.lookup(h, { all: true })) as Addr[];
};

test('SEC-4 분류: 루프백·미지정·매핑 표기로 풀리는 공개 이름은 거절(R2) — 표기를 정규화한다', () => {
  for (const a of ['127.0.0.1', '127.255.255.254', '::1', '::ffff:127.0.0.1', '::FFFF:7F00:1', '0:0:0:0:0:ffff:7f00:1', '::', '0.0.0.0', '0.1.2.3', '[::1]'])
    assert.equal(refused('rebind.example', [a]), true, a);
});

test('SEC-4 분류: 사설·100.64/10·링크 로컬·ULA·site-local·범위 ID는 거절하고, 바로 옆 공인 주소는 허용(R3, 결정 A)', () => {
  for (const a of ['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '100.127.255.255', '169.254.169.254', 'fe80::1', 'fe80::1%12', 'FE80::1', 'fd00::1', 'fc00::1', 'fec0::1'])
    assert.equal(refused('x.example', [a]), true, a);
  for (const a of ['172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '8.8.8.8', '2606:4700::1111'])
    assert.equal(refused('x.example', [a]), false, a);
});

test('SEC-4 분류: v4를 품은 v6는 안의 v4로 판정 — NAT64 공인은 허용, 안이 사설·루프백이면 거절(R4, F11)', () => {
  for (const a of ['64:ff9b::c0a8:101', '64:ff9b::7f00:1', '64:ff9b:1::c0a8:101', '::7f00:1', '::ffff:0:7f00:1', '::ffff:192.168.1.1'])
    assert.equal(refused('x.example', [a]), true, a);
  assert.equal(refused('x.example', ['64:ff9b::808:808']), false, 'NAT64로 본 8.8.8.8');
});

test('SEC-4 분류: 멀티캐스트·브로드캐스트·예약, IP가 아닌 결과는 거절하고 예외를 던지지 않는다(R10, R11, Q14)', () => {
  for (const a of ['224.0.0.1', '239.255.255.250', '255.255.255.255', '240.0.0.1', 'ff02::1', 'not-an-ip', '127.000.000.001', '', 'fe80::1%eth0'])
    assert.equal(refused('x.example', [a]), true, JSON.stringify(a));
  assert.equal(refused('x.example', []), true, '주소 없음');
  assert.doesNotThrow(() => T.isSelfAddress('fe80::1%12'));
  assert.equal(T.isSelfAddress('fe80::1%12'), false);
  assert.equal(T.isSelfAddress('::1%1'), true, '범위 ID를 떼면 루프백');
});

test('SEC-4 분류: 하나라도 내부 주소면 전체 거절(R1, Q6)', () => {
  assert.equal(refused('multi.example', ['203.0.113.7', '127.0.0.1']), true);
  assert.equal(refused('multi.example', ['127.0.0.1', '203.0.113.7']), true);
  assert.equal(refused('multi.example', ['203.0.113.7', '198.51.100.1']), false);
});

test('SEC-4 분류: 예외 이름은 정규화 뒤 localhost·*.localhost만, 그것도 루프백일 때만(R6, R7, Q7)', () => {
  for (const h of ['localhost', 'localhost.', 'LOCALHOST', 'a.localhost', 'A.LocalHost.']) assert.equal(refused(h, ['::1', '127.0.0.1']), false, h);
  assert.equal(refused('a.localhost', ['203.0.113.7']), true, '*.localhost가 공격자 주소로 풀림');
  assert.equal(refused('localhost', ['192.168.1.1']), true, 'localhost가 사설 주소로 풀림');
  for (const h of ['localhost.evil.com', 'x.localhost.evil.com', 'evil-localhost', 'localhost-evil.com', 'xn--localhost', 'localhostx']) assert.equal(refused(h, ['127.0.0.1']), true, h);
});

test('SEC-4 분류: IP 표기(끝 점 포함)는 허용, 이 PC 인터페이스 주소로 풀리는 이름은 거절(R5, R9, Q5)', () => {
  for (const h of ['127.0.0.1', '[::1]', '::1', '192.168.0.1', '127.0.0.1.']) assert.equal(refused(h, [h.replace(/^\[|\]$|\.$/g, '')]), false, h);
  assert.equal(refused('pub.example', ['203.0.113.9'], ['203.0.113.9']), true, '이 PC 주소');
  assert.equal(refused('pub.example', ['203.0.113.9'], ['198.51.100.1']), false);
  assert.equal(refused('pub.example', ['2001:db8::9'], ['2001:DB8:0:0:0:0:0:9']), true, '이 PC 주소(v6 표기 차이)');
});

test('SEC-4 평문: 리바인딩 이름은 403(고정 문구, 이름·주소 없음, nosniff·no-store), 목적지에 닿지 않고, 기록은 rejected 403, 안내 콜백', async () => {
  const up = await plainUpstream();
  const store = createStore();
  let notified = 0;
  const proxy = await startProxy({ port: 0, lookup: fakeDns, onLocalNameRefused: () => notified++, ...attachStore(store) } as any);
  try {
    assert.equal((await curl(proxy.port, [`http://localhost:${up.port}/ok`])).status, 200, '긍정 전제: localhost는 닿는다');
    assert.deepEqual(up.hits, ['/ok']);
    for (const name of ['rebind.example', 'multi.example', 'REBIND.example.', 'scope.example', 'lan.example']) {
      const r = await curl(proxy.port, [`http://${name}:${up.port}/steal`]);
      assert.equal(r.status, 403, `${name}: ${r.status}`);
      assert.match(r.body, /allow-local-names/, '해결법 안내');
      for (const leak of ['rebind', 'multi', 'scope', 'lan.example', '127.0.0.1', '192.168', 'fe80', '203.0.113']) assert.ok(!r.body.toLowerCase().includes(leak), `응답에 ${leak} 없음: ${r.body}`);
      assert.match(r.headers, /x-content-type-options: nosniff/i);
      assert.match(r.headers, /cache-control: no-store/i);
    }
    assert.deepEqual(up.hits, ['/ok'], '리바인딩 요청은 목적지에 닿지 않는다');
    await new Promise((r) => setTimeout(r, 200));
    const rejected = store.list().filter((s: any) => String(s.url).includes('/steal'));
    assert.equal(rejected.length, 5, '거절 기록이 남는다');
    for (const s of rejected) assert.deepEqual([s.error?.code, s.error?.status], ['rejected', 403]);
    assert.equal(notified, 5, '거절마다 안내 콜백');
  } finally {
    await proxy.close();
    await up.close();
  }
});

test('SEC-4 CONNECT: 불투명 터널과 복호화 모두 리바인딩 이름은 403(200·인증서 발급 전), allowLocalNames면 허용', async () => {
  const up = await plainUpstream();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-sec4-'));
  const ca = await loadOrCreateCA(dir);
  let notified = 0;
  const opaque = await startProxy({ port: 0, tunnel: true, lookup: fakeDns, onLocalNameRefused: () => notified++ } as any);
  const mitm = await startProxy({ port: 0, ca, lookup: fakeDns, onLocalNameRefused: () => notified++ } as any);
  const open = await startProxy({ port: 0, tunnel: true, lookup: fakeDns, allowLocalNames: true } as any);
  try {
    assert.match(await connectLine(opaque.port, `localhost:${up.port}`), /^HTTP\/1\.1 200 /, '긍정 전제: localhost 터널은 열린다');
    for (const p of [opaque, mitm])
      for (const target of [`rebind.example:${up.port}`, `multi.example:${up.port}`, 'lan.example:443', `scope.example:${up.port}`]) {
        const res = await connectLine(p.port, target);
        assert.match(res, /^HTTP\/1\.1 403 /, `${target}: ${res.split('\r\n')[0]}`);
        assert.match(res, /allow-local-names/);
        assert.ok(!/rebind|multi|lan\.example|scope|127\.0\.0\.1|192\.168|fe80/i.test(res.split('\r\n\r\n')[1] ?? ''), `본문에 이름·주소 없음: ${res}`);
      }
    assert.equal(notified, 8);
    assert.match(await connectLine(open.port, `rebind.example:${up.port}`), /^HTTP\/1\.1 200 /, 'allowLocalNames면 허용');
  } finally {
    await opaque.close();
    await mitm.close();
    await open.close();
    await up.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SEC-4 옵션: allowLocalNames면 평문 리바인딩 이름도 닿는다, parseArgs --allow-local-names', async () => {
  const up = await plainUpstream();
  const proxy = await startProxy({ port: 0, lookup: fakeDns, allowLocalNames: true } as any);
  try {
    assert.equal((await curl(proxy.port, [`http://rebind.example:${up.port}/allowed`])).status, 200);
    assert.deepEqual(up.hits, ['/allowed']);
  } finally {
    await proxy.close();
    await up.close();
  }
  assert.deepEqual(parseArgs(['--allow-local-names']), { port: 8080, allowLocalNames: true });
  assert.deepEqual(parseArgs(['--port', '9000', '--allow-local-names', '--decrypt']), { port: 9000, decrypt: true, allowLocalNames: true });
  assert.ok('error' in parseArgs(['--allow-local-names', '--allow-local-names']), '두 번은 오류');
});

// 임시 포트 범위(49152~) 밖에서 P가 빈 번호를 고른다(UI-6 교훈)
async function freePort() {
  for (;;) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    const ok = await new Promise<boolean>((r) => {
      const s = net.createServer();
      s.once('error', () => r(false));
      s.listen(p, '127.0.0.1', () => s.close(() => r(true)));
    });
    if (ok) return p;
  }
}

test('SEC-4 실행: npm start 프록시는 이 PC 이름(사설·링크 로컬로 풀림)을 거절하고 터미널에 --allow-local-names 안내를 한 번만 찍는다', async () => {
  const P = await freePort();
  const closed = await freePort();
  const child = spawn(process.execPath, ['src/index.ts', '--port', String(P), '--no-dashboard'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (c) => (out += c));
  child.stderr.setEncoding('utf8').on('data', (c) => (out += c));
  try {
    const end = Date.now() + 10000;
    while (!out.includes('프록시를 시작했습니다') && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    assert.match(out, /프록시를 시작했습니다/, '긍정 전제: 시작 줄');
    const me = os.hostname();
    const r1 = await curl(P, [`http://${me}:${closed}/x`]);
    const r2 = await curl(P, [`http://${me}:${closed}/y`]);
    assert.deepEqual([r1.status, r2.status], [403, 403], `컴퓨터 이름 ${me}`);
    assert.ok(!r1.body.toLowerCase().includes(me.toLowerCase()), '응답에 컴퓨터 이름 없음');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(out.split('\n').filter((l) => l.includes('--allow-local-names')).length, 1, `안내 한 번: ${out}`);
  } finally {
    child.kill();
  }
});
