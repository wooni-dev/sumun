// [SEC-T] SEC 큰 단위 테스트: 안전장치를 사용자 흐름 처음부터 끝까지 확인한다.
//
//   실제 curl(평문 POST, 닫힌 포트, localhost 개발 서버) ─┐
//   CONNECT + TLS(GET /hello) ────────────────────────────┼─▶ [프록시 127.0.0.1 (+ [::1] 같은 포트)] ─▶ [저장소] ─▶ [대시보드 127.0.0.1 (+ [::1])]
//                                                          ▼                                                          │ API(토큰)
//                                                     목적지(평문·HTTPS)                                               ▼
//                                                                                          목록·상세 — HTTPS 상세에 목적지 인증서(발급자·SHA-256)
//   막는 것: 공개 이름이 루프백·사설 주소로 풀리는 요청(DNS 리바인딩) — 평문 403·목적지에 닿지 않음, CONNECT 거절. allowLocalNames면 허용.
//
// 이전 큰 단위의 사용자 행동(PRX-T 1·2, TLS-T 1, STO-T 1, UI-T 1)을 같은 실행 안에서 다시 하고(O42), 그 뒤에 SEC 단계를 붙인다.
// 마지막 작은 단위(SEC-8)가 src/tls/peer-cert.ts를 만들기 전까지는 대기(todo)다(INFRA-9).
// 사례·결정: docs/ai/sec-cases.md(Q1·Q2·Q6, S1~S3·S6·S7·S17·S18, F1). CA는 임시 폴더에 매번 새로 만든다. Windows 인증서 저장소와 %LOCALAPPDATA%\sumun은 건드리지 않는다.
// SEC-6(폴더 권한)·SEC-7(인증서 저장소·시스템 프록시 안내)은 이 PC의 상태에 따라 결과가 달라 여기서 보지 않는다(작은 단위 테스트와 보고서 실측).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import dns from 'node:dns';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';

const P = 'src/tls/peer-cert.ts';
const WAIT = { todo: !existsSync(P) && `대기: ${P}` };

type Pem = { certPem: string; keyPem: string };
type Res = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };
type Addr = { address: string; family: number };

// 같은 프로세스의 프록시가 응답할 수 있게 비동기로 실행한다(PRX-T와 같은 방식)
const curl = (proxyPort: number, args: string[]) =>
  new Promise<{ status: number; body: string }>((resolve) =>
    execFile('curl.exe', ['-s', '-m', '10', '-x', `http://127.0.0.1:${proxyPort}`, '-w', '\n%{http_code}', ...args], { maxBuffer: 16 * 1024 * 1024 }, (_e, out) => {
      const i = out.lastIndexOf('\n');
      resolve({ body: out.slice(0, i), status: Number(out.slice(i + 1)) });
    }),
  );

const until = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
};

// 대시보드에 직접(프록시 없이) 보내는 요청
function req(port: number, urlPath: string, headers: Record<string, string> = {}) {
  return new Promise<Res>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: urlPath, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    r.setTimeout(5000, () => r.destroy(new Error(`대시보드 응답 없음(5초): ${urlPath}`)));
    r.end();
  });
}

// 평문 목적지: 받은 본문을 그대로 돌려주고, 받은 요청 경로를 센다
async function plainUpstream() {
  const hits: string[] = [];
  const server = http.createServer((q, res) => {
    hits.push(String(q.url));
    const chunks: Buffer[] = [];
    q.on('data', (c: Buffer) => chunks.push(c));
    q.on('end', () => {
      const body = Buffer.concat(chunks);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': body.length }).end(body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as net.AddressInfo).port, hits, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) };
}

async function closedPort() {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

// CONNECT → 같은 소켓에서 TLS(프록시 CA만 믿음) → HTTP 요청 원문 → 응답 원문 (TLS-T와 같은 방식)
async function httpsViaProxy(proxyPort: number, host: string, port: number, ca: string, request: string) {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `${host}:${port}`, agent: false });
    r.on('connect', (res, s) => (res.statusCode === 200 ? resolve(s) : reject(new Error(`CONNECT ${res.statusCode}`))));
    r.on('error', reject);
    r.setTimeout(3000, () => r.destroy(new Error('CONNECT 응답 없음(3초)')));
    r.end();
  });
  const t = tls.connect({ socket, servername: host, ca, ALPNProtocols: ['http/1.1'] });
  await new Promise<void>((resolve, reject) => (t.once('secureConnect', () => resolve()), t.once('error', reject)));
  return new Promise<string>((resolve) => {
    let buf = '';
    t.on('data', (c) => (buf += c));
    for (const ev of ['end', 'close', 'error']) t.on(ev, () => resolve(buf));
    t.write(request);
  });
}

// 프록시에 CONNECT만 보내고 첫 응답 줄을 돌려준다(닫히면 빈 문자열)
function connectLine(proxyPort: number, target: string) {
  return new Promise<string>((resolve) => {
    const s = net.connect(proxyPort, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = '';
    const done = () => (s.destroy(), resolve(buf.split('\r\n')[0]));
    s.on('data', (c) => ((buf += c), buf.includes('\r\n') && done()));
    s.on('close', done);
    s.on('error', done);
    s.setTimeout(5000, done);
  });
}

// 다른 프로그램처럼 [::1]의 같은 포트를 열어 본다: 'LISTENING'(열림 — 선점 가능) 또는 오류 코드
function squat(port: number) {
  return new Promise<string>((resolve) => {
    const s = net.createServer();
    s.once('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'ERR'));
    s.listen(port, '::1', () => s.close(() => resolve('LISTENING')));
  });
}

// 객체 안의 모든 문자열(키 이름은 빼고 값만)
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const hex = (s: string) => s.replace(/[^0-9a-f]/gi, '').toLowerCase();

async function modules() {
  const { createStore } = await import('../../src/store/store.ts');
  const { attachStore } = await import('../../src/store/attach.ts');
  const { startProxy } = await import('../../src/proxy/server.ts');
  const { startDashboard } = await import('../../src/dashboard/server.ts');
  const { loadOrCreateCA, issueCert } = (await import('../../src/ca/ca.ts')) as {
    loadOrCreateCA: (dir: string) => Promise<Pem>;
    issueCert: (ca: Pem, hosts: string[]) => Promise<Pem>;
  };
  return { createStore, attachStore, startProxy, startDashboard, loadOrCreateCA, issueCert } as any;
}

test('SEC 흐름: 이전 행동 뒤 HTTPS 상세에 목적지 인증서(발급자·SHA-256)가 있고, 프록시·대시보드가 [::1] 같은 포트도 차지하며, localhost 개발 서버는 그대로 기록된다', WAIT, async () => {
  const m = await modules();
  const dirs = [mkdtempSync(path.join(os.tmpdir(), 'sumun-sect-proxy-')), mkdtempSync(path.join(os.tmpdir(), 'sumun-sect-up-'))];
  const proxyCA = await m.loadOrCreateCA(dirs[0]);
  const upCA = await m.loadOrCreateCA(dirs[1]);
  const upCert = await m.issueCert(upCA, ['localhost', '127.0.0.1']);
  const upX = new X509Certificate(upCert.certPem);
  const upIssuerCN = (new X509Certificate(upCA.certPem).subject.split('\n').find((l) => l.startsWith('CN=')) ?? '').slice(3);
  const secure = https.createServer({ cert: upCert.certPem, key: upCert.keyPem }, (q, res) => {
    q.resume();
    q.on('end', () => res.writeHead(200, { 'content-type': 'text/plain' }).end('secure-hello'));
  });
  await new Promise<void>((r) => secure.listen(0, '127.0.0.1', () => r()));
  const U = (secure.address() as net.AddressInfo).port;
  const plain = await plainUpstream();
  const closed = await closedPort();

  const store = m.createStore();
  const dash = await m.startDashboard({ store, port: 0 });
  const proxy = await m.startProxy({ port: 0, ca: proxyCA, upstreamCA: [upCA.certPem], dashboardPort: dash.port, ...m.attachStore(store) });
  const done = () => store.list().filter((s: any) => s.state === 'done' && s.method !== 'CONNECT');
  const auth = { authorization: `Bearer ${dash.token}` };
  try {
    // --- 이전 큰 단위의 사용자 행동(O42) ---
    const postUrl = `http://127.0.0.1:${plain.port}/submit?x=1`;
    const a = await curl(proxy.port, ['-H', 'Cookie: k=PLAIN-COOKIE', '--data-binary', 'hello-sumun', postUrl]); // PRX-T 1
    assert.equal(a.status, 200);
    assert.equal(a.body, 'hello-sumun');
    assert.equal((await curl(proxy.port, [`http://127.0.0.1:${closed}/`])).status, 502); // PRX-T 2
    const raw = await httpsViaProxy(proxy.port, 'localhost', U, proxyCA.certPem, `GET /hello?q=1 HTTP/1.1\r\nHost: localhost:${U}\r\nConnection: close\r\n\r\n`); // TLS-T 1
    assert.match(raw, /^HTTP\/1\.1 200/);
    assert.ok(raw.includes('secure-hello'));
    await until(() => done().length >= 3); // STO-T 1
    assert.equal(done().length, 3, '저장소에 완료 3건');
    const list = JSON.parse((await req(dash.port, '/api/flows', auth)).body.toString()); // UI-T 1
    assert.equal(list.items.filter((s: any) => s.state === 'done' && s.method !== 'CONNECT').length, 3);
    const secureItem = list.items.find((s: any) => s.method === 'GET' && String(s.url).includes('/hello?q=1'));
    assert.ok(secureItem, '목록에 HTTPS 기록이 있다');
    const detailRes = await req(dash.port, `/api/flows/${secureItem.id}`, auth);
    assert.equal(detailRes.status, 200);
    const detail = JSON.parse(detailRes.body.toString());

    // --- SEC 단계 ---
    // Q6(SEC-8): HTTPS 상세의 tls에 목적지 인증서의 SHA-256과 발급자
    assert.ok(detail.tls, '긍정 전제: 복호화한 기록에는 tls가 있다');
    const tlsText = strings(detail.tls);
    assert.ok(tlsText.some((s) => hex(s) === hex(upX.fingerprint256)), `상세 tls에 목적지 인증서 SHA-256: ${JSON.stringify(detail.tls)}`);
    assert.ok(upIssuerCN.length > 0, '긍정 전제: 목적지 CA 이름을 읽었다');
    assert.ok(tlsText.some((s) => s.includes(upIssuerCN)), `상세 tls에 발급자 ${upIssuerCN}: ${JSON.stringify(detail.tls)}`);

    // Q2(SEC-5): 다른 프로그램이 [::1]의 같은 포트를 열 수 없다(프록시·대시보드 모두)
    assert.equal(await squat(proxy.port), 'EADDRINUSE', '프록시 포트의 [::1]');
    assert.equal(await squat(dash.port), 'EADDRINUSE', '대시보드 포트의 [::1]');

    // F1: localhost 개발 서버는 옵션 없이도 기록된다(리바인딩 차단이 막으면 안 되는 것)
    const before = plain.hits.length;
    const dev = await curl(proxy.port, ['--data-binary', 'dev-body', `http://localhost:${plain.port}/dev`]);
    assert.equal(dev.status, 200);
    assert.equal(plain.hits.length, before + 1, '개발 서버에 닿았다');
    await until(() => done().some((s: any) => String(s.url).includes('/dev')));
    assert.ok(done().some((s: any) => String(s.url).includes(`localhost:${plain.port}/dev`)), 'localhost 개발 서버 요청이 기록된다');
  } finally {
    await proxy.close();
    await dash.close();
    await plain.close();
    await new Promise<void>((r) => (secure.closeAllConnections(), secure.close(() => r())));
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  }
});

test('SEC 보호: 공개 이름이 루프백·사설 주소로 풀리면(DNS 리바인딩) 평문은 403이고 목적지에 닿지 않으며 CONNECT도 거절된다 — allowLocalNames면 허용', WAIT, async () => {
  const m = await modules();
  const plain = await plainUpstream();
  // 공격자가 바꿔 놓은 DNS를 흉내 낸다: rebind.example → 127.0.0.1, lan.example → 사설 주소. 나머지는 실제 이름 해석
  const lookup = async (h: string): Promise<Addr[]> => {
    if (h === 'rebind.example') return [{ address: '127.0.0.1', family: 4 }];
    if (h === 'lan.example') return [{ address: '10.255.255.1', family: 4 }];
    return (await dns.promises.lookup(h, { all: true })) as Addr[];
  };
  const store = m.createStore();
  const proxy = await m.startProxy({ port: 0, tunnel: true, lookup, ...m.attachStore(store) });
  let open: any;
  try {
    // 긍정 전제(O30): localhost·127.0.0.1(F1)은 닿는다 — 목적지 카운터가 동작한다
    assert.equal((await curl(proxy.port, [`http://localhost:${plain.port}/ok-local`])).status, 200);
    assert.equal((await curl(proxy.port, [`http://127.0.0.1:${plain.port}/ok-ip`])).status, 200);
    assert.deepEqual(plain.hits, ['/ok-local', '/ok-ip']);

    // S1: 공개 이름 → 127.0.0.1 = 403, 목적지에 닿지 않는다
    const r1 = await curl(proxy.port, [`http://rebind.example:${plain.port}/steal`]);
    assert.equal(r1.status, 403, `rebind.example → 127.0.0.1: ${r1.status} ${r1.body.slice(0, 120)}`);
    assert.ok(!plain.hits.includes('/steal'), '리바인딩 요청은 목적지에 닿지 않는다');
    // S3: 공개 이름 → 사설 주소 = 403(연결을 시도하지 않고 바로)
    const r2 = await curl(proxy.port, ['http://lan.example/router']);
    assert.equal(r2.status, 403, `lan.example → 10.x: ${r2.status}`);
    // S2: CONNECT도 거절
    const line = await connectLine(proxy.port, `rebind.example:${plain.port}`);
    assert.match(line, /^HTTP\/1\.1 \d{3}/, `긍정 전제: CONNECT 응답 줄이 있다: ${JSON.stringify(line)}`);
    assert.doesNotMatch(line, / 200 /, `CONNECT rebind.example: ${line}`);

    // Q1 옵션: allowLocalNames면 같은 요청이 닿는다(hosts 파일 개발 이름 — F1)
    open = await m.startProxy({ port: 0, tunnel: true, lookup, allowLocalNames: true, ...m.attachStore(m.createStore()) });
    const r3 = await curl(open.port, [`http://rebind.example:${plain.port}/allowed`]);
    assert.equal(r3.status, 200);
    assert.ok(plain.hits.includes('/allowed'));
  } finally {
    await open?.close();
    await proxy.close();
    await plain.close();
  }
});
