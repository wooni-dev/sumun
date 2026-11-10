// [SEC-8] 새 동작: 목적지 인증서(주체·발급자·SAN·SHA-256·유효 기간)를 복호화한 요청의 기록과 대시보드 상세에. 사례·결정은 docs/ai/sec8-cases.md(P1~P15, F1~F6, Q1~Q5).
// 목적지·CA는 모두 127.0.0.1과 임시로 만든 인증서다. Windows 인증서 저장소와 %LOCALAPPDATA%\sumun은 건드리지 않는다.
//   src/tls/peer-cert.ts: peerCertOf(socket), peerCertCost(c), copyPeerCert(c), PEER_MAX
//   Flow.tls.peer / Flow.tls.peerUnread, store copyFlow·costOf, view.js peerCertRows(f)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import forge from 'node-forge';
import { loadOrCreateCA } from '../../src/ca/ca.ts';
import { startProxy } from '../../src/proxy/server.ts';
import { createStore } from '../../src/store/store.ts';
import { startDashboard } from '../../src/dashboard/server.ts';
import { peerCertOf, PEER_MAX, type PeerCert } from '../../src/tls/peer-cert.ts';
import * as view from '../../src/dashboard/public/view.js';
import type { Flow } from '../../src/flow/flow.ts';

const temps: string[] = [];
after(() => temps.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-sec8-'));
  temps.push(d);
  return d;
};

// ---------------- 인증서 만들기(node-forge) ----------------
const { pki } = forge;
type Attr = { name?: string; shortName?: string; value: string };
function keys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;
  return { pem, priv: pki.privateKeyFromPem(pem), pub: pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }) as string) };
}
let serial = 1;
function makeCA(cn: string) {
  const k = keys();
  const c = pki.createCertificate();
  c.publicKey = k.pub;
  c.serialNumber = '01' + (serial++).toString(16).padStart(6, '0');
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 30 * 86_400_000);
  const attrs = [{ name: 'commonName', value: cn }];
  c.setSubject(attrs);
  c.setIssuer(attrs);
  c.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true }]);
  c.sign(k.priv, forge.md.sha256.create());
  return { cert: c, certPem: pki.certificateToPem(c), priv: k.priv };
}
function makeLeaf(ca: ReturnType<typeof makeCA>, attrs: Attr[]) {
  const k = keys();
  const c = pki.createCertificate();
  c.publicKey = k.pub;
  c.serialNumber = '02' + (serial++).toString(16).padStart(6, '0');
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 20 * 86_400_000);
  c.setSubject(attrs);
  c.setIssuer(ca.cert.subject.attributes);
  c.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] },
  ]);
  c.sign(ca.priv, forge.md.sha256.create());
  return { certPem: pki.certificateToPem(c), keyPem: k.pem };
}
const upCA = makeCA('sec8 upstream CA');
const leaf = makeLeaf(upCA, [{ name: 'commonName', value: 'localhost' }, { name: 'organizationName', value: 'Example Org' }]);
const leafX = new X509Certificate(leaf.certPem);

// 목적지 TLS 서버. mode: ok(200) / hang(응답 없음) / garbage(HTTP가 아닌 응답)
async function upstream(cert: { certPem: string; keyPem: string }, mode: 'ok' | 'hang' | 'garbage' = 'ok', chain = '') {
  const opts = { cert: cert.certPem + chain, key: cert.keyPem };
  const server =
    mode === 'garbage'
      ? tls.createServer(opts, (s) => s.once('data', () => s.end('garbage garbage\r\n\r\n')))
      : https.createServer(opts, (q, res) => {
          q.resume();
          if (mode === 'ok') q.on('end', () => res.writeHead(200, { 'content-type': 'text/plain' }).end('secure-hello'));
        });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return {
    port: (server.address() as net.AddressInfo).port,
    close: () => new Promise<void>((r) => ((server as https.Server).closeAllConnections?.(), server.close(() => r()))),
  };
}

// CONNECT → 같은 소켓에서 TLS(프록시 CA) → 요청 원문 → 응답 원문 (SEC-T와 같은 방식)
async function httpsViaProxy(proxyPort: number, port: number, ca: string) {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `localhost:${port}`, agent: false });
    r.on('connect', (res, s) => (res.statusCode === 200 ? resolve(s) : reject(new Error(`CONNECT ${res.statusCode}`))));
    r.on('error', reject);
    r.end();
  });
  const t = tls.connect({ socket, servername: 'localhost', ca, ALPNProtocols: ['http/1.1'] });
  await new Promise<void>((resolve, reject) => (t.once('secureConnect', () => resolve()), t.once('error', reject)));
  return new Promise<string>((resolve) => {
    let buf = '';
    t.on('data', (c) => (buf += c));
    for (const ev of ['end', 'close', 'error']) t.on(ev, () => resolve(buf));
    t.write(`GET /x HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\n\r\n`);
  });
}
const until = async (cond: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
};
// 프록시(복호화)를 띄우고 터널 안 요청 기록(GET)만 모은다
async function decryptingProxy(o: { upstreamTimeoutMs?: number } = {}) {
  const proxyCA = await loadOrCreateCA(path.join(tmp(), 'ca'));
  const flows: Flow[] = [];
  const proxy = await startProxy({ port: 0, ca: proxyCA, upstreamCA: [upCA.certPem], upstreamTimeoutMs: o.upstreamTimeoutMs, onFlow: (f: Flow) => void (f.request.method === 'GET' && flows.push(f)) });
  return { proxy, flows, caPem: proxyCA.certPem };
}
const hexOf = (s: string) => s.replace(/[^0-9a-f]/gi, '').toLowerCase();

// ---------------- peerCertOf (P1·P2·P3·P4·P5·Q4) ----------------
test('Q6·P2: peerCertOf — 실제 TLS 소켓에서 주체·발급자·SAN·SHA-256(말단)·유효 기간(epoch ms). 부른 뒤에도 getPeerCertificate()가 그대로 값을 준다', async () => {
  const up = await upstream(leaf);
  const t = tls.connect({ host: '127.0.0.1', port: up.port, servername: 'localhost', ca: upCA.certPem });
  try {
    await new Promise<void>((r, j) => (t.once('secureConnect', () => r()), t.once('error', j)));
    const c = peerCertOf(t) as PeerCert;
    assert.ok(c, '값이 있어야 함');
    assert.ok(c.subject.split('\n').includes('CN=localhost') && c.subject.includes('O=Example Org'), c.subject);
    assert.ok(c.issuer.includes('CN=sec8 upstream CA'), c.issuer);
    assert.ok(c.san.includes('DNS:localhost') && c.san.includes('127.0.0.1'), c.san);
    assert.equal(c.sha256, leafX.fingerprint256);
    assert.equal(c.validTo, Date.parse(leafX.validTo));
    assert.equal(c.validFrom, Date.parse(leafX.validFrom));
    assert.ok(!c.truncated);
    assert.equal(t.getPeerCertificate().fingerprint256, leafX.fingerprint256, 'P2: 그 뒤에도 값이 남아 있다');
  } finally {
    t.destroy();
    await up.close();
  }
});

test('P2·P3: 빈 값({}·null)이면 undefined. getPeerCertificate는 한 번만 부르고 getPeerX509Certificate는 부르지 않는다', () => {
  let calls = 0;
  const fake = (v: unknown) => ({
    getPeerCertificate: () => (calls++, v),
    getPeerX509Certificate: () => {
      throw new Error('getPeerX509Certificate를 부르면 안 됨');
    },
  });
  assert.equal(peerCertOf(fake({}) as never), undefined);
  assert.equal(peerCertOf(fake(null) as never), undefined);
  assert.equal(calls, 2);
  // 전제: 진짜 값이 있으면 읽는다(fingerprint256·raw)
  const ok = peerCertOf(fake({ raw: leafX.raw, fingerprint256: leafX.fingerprint256 }) as never);
  assert.equal(ok?.sha256, leafX.fingerprint256);
  assert.equal(calls, 3);
});

function certOf(attrs: Attr[]) {
  const der = Buffer.from(forge.asn1.toDer(pki.certificateToAsn1(pki.certificateFromPem(makeLeaf(upCA, attrs).certPem))).getBytes(), 'binary');
  const x = new X509Certificate(der);
  const c = peerCertOf({ getPeerCertificate: () => ({ raw: x.raw, fingerprint256: x.fingerprint256 }) } as never);
  assert.ok(c, '인증서 값이 있어야 함');
  return c;
}

test('P4: 같은 이름 둘(CN 2개)은 줄 둘, 줄바꿈이 든 CN은 가짜 줄을 만들지 않는다(이스케이프)', () => {
  const two = certOf([{ name: 'commonName', value: 'a.test' }, { name: 'commonName', value: 'b.test' }]);
  const lines = two.subject.split('\n');
  assert.ok(lines.includes('CN=a.test') && lines.includes('CN=b.test'), two.subject);
  assert.ok(!two.subject.includes('a.test,b.test'));
  const nl = certOf([{ name: 'commonName', value: 'evil.test\nO=Google Trust Services' }]);
  assert.ok(!nl.subject.split('\n').some((l) => l.startsWith('O=Google')), JSON.stringify(nl.subject));
  assert.ok(nl.subject.includes('evil.test'), nl.subject);
});

test('Q4·P6: 칸마다 PEER_MAX(2,048)자에서 자르고 truncated: true', () => {
  assert.equal(PEER_MAX, 2048);
  const c = certOf([{ name: 'commonName', value: 'x'.repeat(10_000) }]);
  assert.ok(c.subject.length <= PEER_MAX, String(c.subject.length));
  assert.equal(c.truncated, true);
  assert.ok(c.subject.startsWith('CN=xxxx'));
});

// ---------------- 프록시 기록 (P1·P3·P5·Q1) ----------------
test('Q6: 복호화한 요청의 기록 tls.peer에 목적지 인증서 — SHA-256·발급자', async () => {
  const up = await upstream(leaf);
  const { proxy, flows, caPem } = await decryptingProxy();
  try {
    assert.match(await httpsViaProxy(proxy.port, up.port, caPem), /^HTTP\/1\.1 200/);
    await until(() => flows.length >= 1);
    const p = flows[0].tls?.peer;
    assert.ok(p, JSON.stringify(flows[0].tls));
    assert.equal(p.sha256, leafX.fingerprint256);
    assert.ok(p.issuer.includes('sec8 upstream CA'));
  } finally {
    await proxy.close();
    await up.close();
  }
});

test('P1: TLS는 성공했는데 HTTP가 실패한 요청(응답 없음 timeout, 깨진 응답 bad-response)에도 인증서가 있다', async () => {
  const hang = await upstream(leaf, 'hang');
  const bad = await upstream(leaf, 'garbage');
  const { proxy, flows, caPem } = await decryptingProxy({ upstreamTimeoutMs: 500 });
  try {
    await httpsViaProxy(proxy.port, hang.port, caPem);
    await httpsViaProxy(proxy.port, bad.port, caPem);
    await until(() => flows.length >= 2);
    const byPort = (p: number) => flows.find((f) => f.request.target?.port === p)!;
    const h = byPort(hang.port);
    const g = byPort(bad.port);
    assert.equal(h?.error?.code, 'timeout', JSON.stringify(h?.error));
    assert.equal(g?.error?.code, 'bad-response', JSON.stringify(g?.error));
    assert.equal(h.tls?.peer?.sha256, leafX.fingerprint256, `timeout: ${JSON.stringify(h.tls)}`);
    assert.equal(g.tls?.peer?.sha256, leafX.fingerprint256, `bad-response: ${JSON.stringify(g.tls)}`);
  } finally {
    await proxy.close();
    await hang.close();
    await bad.close();
  }
});

test('P3: 같은 목적지에 두 번 요청해도 두 기록 모두 인증서가 있다', async () => {
  const up = await upstream(leaf);
  const { proxy, flows, caPem } = await decryptingProxy();
  try {
    await httpsViaProxy(proxy.port, up.port, caPem);
    await httpsViaProxy(proxy.port, up.port, caPem);
    await until(() => flows.length >= 2);
    assert.equal(flows.length, 2);
    for (const f of flows) assert.equal(f.tls?.peer?.sha256, leafX.fingerprint256, JSON.stringify(f.tls));
  } finally {
    await proxy.close();
    await up.close();
  }
});

test('P5: 목적지가 이름만 같은 가짜 "중간" 인증서를 붙여도 기록에는 말단 인증서만 — 가짜의 지문이 없다', async () => {
  const fake = makeCA('sec8 upstream CA'); // 진짜 CA와 이름만 같은 자체 서명
  const fakeX = new X509Certificate(fake.certPem);
  const up = await upstream(leaf, 'ok', fake.certPem);
  const { proxy, flows, caPem } = await decryptingProxy();
  try {
    assert.match(await httpsViaProxy(proxy.port, up.port, caPem), /^HTTP\/1\.1 200/, '긍정 전제: 검증은 성공');
    await until(() => flows.length >= 1);
    assert.equal(flows[0].tls?.peer?.sha256, leafX.fingerprint256);
    const all = hexOf(JSON.stringify(flows[0]));
    assert.ok(!all.includes(hexOf(fakeX.fingerprint256)), '가짜 중간의 SHA-256');
    assert.ok(!all.includes(hexOf(fakeX.fingerprint)), '가짜 중간의 SHA-1');
  } finally {
    await proxy.close();
    await up.close();
  }
});

test('Q1: 검증에 실패한 목적지(믿지 않는 CA)는 bad-certificate이고 인증서 칸이 없다 — 기록의 tls는 있다(전제)', async () => {
  const other = makeLeaf(makeCA('untrusted CA'), [{ name: 'commonName', value: 'localhost' }]);
  const up = await upstream(other);
  const good = await upstream(leaf);
  const { proxy, flows, caPem } = await decryptingProxy();
  try {
    await httpsViaProxy(proxy.port, up.port, caPem);
    await until(() => flows.length >= 1);
    assert.equal(flows[0].error?.code, 'bad-certificate');
    assert.ok(flows[0].tls, '긍정 전제: 복호화 기록');
    assert.equal(flows[0].tls?.peer, undefined);
    assert.equal(flows[0].tls?.peerUnread, undefined);
    // 같은 실행에서 믿는 목적지는 인증서가 있다(긍정 전제 — O30)
    await httpsViaProxy(proxy.port, good.port, caPem);
    await until(() => flows.length >= 2);
    assert.equal(flows[1].tls?.peer?.sha256, leafX.fingerprint256);
  } finally {
    await proxy.close();
    await up.close();
    await good.close();
  }
});

// ---------------- 저장소 (P6·P7) ----------------
const peer = (o: Partial<PeerCert> = {}): PeerCert => ({ subject: 'CN=a.test', issuer: 'CN=ca', san: 'DNS:a.test', sha256: leafX.fingerprint256, validFrom: 1, validTo: 2, ...o });
let nextId = 1;
const flowWith = (tlsPart: Flow['tls']): Flow => ({
  id: nextId++,
  startedAt: Date.now(),
  durationMs: 1,
  request: { method: 'GET', url: '/x', httpVersion: '1.1', headers: [['host', 'a.test']], target: { scheme: 'https', host: 'a.test', port: 443, path: '/x' }, body: Buffer.alloc(0), bodySize: 0, bodyTruncated: false },
  ...(tlsPart ? { tls: tlsPart } : {}),
});

test('P7: 저장소의 get()이 tls.peer·peerUnread를 복사해 준다 — 받은 사본을 고쳐도 저장된 것은 그대로', () => {
  const store = createStore();
  const f = flowWith({ sni: 'a.test', peer: peer() });
  store.addFlow(f);
  const got = store.get(f.id)!;
  assert.deepEqual(got.tls?.peer, peer());
  got.tls!.peer!.subject = 'CN=changed';
  assert.equal(store.get(f.id)!.tls?.peer?.subject, 'CN=a.test');
  const u = flowWith({ sni: null, peerUnread: true });
  store.addFlow(u);
  assert.equal(store.get(u.id)!.tls?.peerUnread, true);
});

test('P6: 인증서 글자는 저장소 메모리 계산(bytes)에 들어간다', () => {
  const a = createStore();
  a.addFlow(flowWith({ sni: 'a.test' }));
  const b = createStore();
  const big = 'x'.repeat(PEER_MAX);
  b.addFlow(flowWith({ sni: 'a.test', peer: peer({ subject: big, issuer: big, san: big }) }));
  assert.ok(b.stats().bytes - a.stats().bytes >= 3 * 2 * PEER_MAX, `${a.stats().bytes} → ${b.stats().bytes}`);
});

test('Q6: 대시보드 상세 API(/api/flows/<id>)에 tls.peer', async () => {
  const store = createStore();
  const f = flowWith({ sni: 'a.test', peer: peer() });
  store.addFlow(f);
  const dash = await startDashboard({ store, port: 0 });
  try {
    const body = await new Promise<string>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: dash.port, path: `/api/flows/${f.id}`, headers: { authorization: `Bearer ${dash.token}` }, agent: false }, (res) => {
        let s = '';
        res.on('data', (c) => (s += c));
        res.on('end', () => resolve(s));
      });
      r.on('error', reject);
      r.end();
    });
    assert.deepEqual(JSON.parse(body).tls?.peer, peer());
  } finally {
    await dash.close();
  }
});

// ---------------- 화면 (P4·P9·P11·P13·Q5) ----------------
const rowsOf = (f: unknown) => view.peerCertRows(f) as [string, string][];
const valueOf = (rows: [string, string][], label: string) => rows.filter(([k]) => k === label).map(([, v]) => v);

test('Q5·P4: peerCertRows — 주체·발급자는 RDN 줄마다 한 행, SAN, SHA-256, 유효 기간(현지 + UTC)', () => {
  const p = peer({ subject: 'CN=a.test\nO=Example Org', issuer: 'CN=ca', validFrom: Date.UTC(2026, 0, 2, 3, 4), validTo: Date.UTC(2026, 11, 30, 23, 59) });
  const rows = rowsOf({ tls: { sni: 'a.test', peer: p } });
  assert.deepEqual(valueOf(rows, '목적지 인증서 주체'), ['CN=a.test', 'O=Example Org']);
  assert.deepEqual(valueOf(rows, '목적지 인증서 발급자'), ['CN=ca']);
  assert.deepEqual(valueOf(rows, '목적지 인증서 SAN'), ['DNS:a.test']);
  assert.deepEqual(valueOf(rows, '목적지 인증서 SHA-256'), [leafX.fingerprint256]);
  const v = valueOf(rows, '목적지 인증서 유효 기간');
  assert.equal(v.length, 1);
  assert.ok(v[0].includes('UTC') && v[0].includes('2026-01-02 03:04') && v[0].includes('2026-12-30 23:59'), v[0]);
  for (const [k, val] of rows) assert.ok(typeof k === 'string' && typeof val === 'string');
});

test('Q4: 잘린 인증서는 "잘림" 안내 행', () => {
  const rows = rowsOf({ tls: { sni: null, peer: peer({ truncated: true }) } });
  assert.ok(valueOf(rows, '목적지 인증서').some((v) => v.includes('잘림')), JSON.stringify(rows));
  assert.ok(!valueOf(rowsOf({ tls: { sni: null, peer: peer() } }), '목적지 인증서').some((v) => v.includes('잘림')));
});

test('P9: 인증서가 없을 때 이유 — 검증 실패·읽지 못함·목적지 TLS 연결 없음. 복호화 기록이 아니면 행 없음', () => {
  const reason = (f: unknown) => valueOf(rowsOf(f), '목적지 인증서');
  assert.match(reason({ tls: { sni: 'a.test' }, error: { by: 'upstream', code: 'bad-certificate', status: 502 } })[0] ?? '', /검증/);
  assert.match(reason({ tls: { sni: 'a.test', peerUnread: true } })[0] ?? '', /읽지 못/);
  assert.match(reason({ tls: { sni: 'a.test' }, error: { by: 'proxy', code: 'rejected', status: 403 } })[0] ?? '', /연결/);
  assert.deepEqual(rowsOf({ request: {} }), []);
  assert.ok(rowsOf({ tls: { sni: 'a.test', peer: peer() } }).length >= 5, '긍정 전제: 인증서가 있으면 행이 있다');
});

test('P13: HTML·제어 문자가 든 주체도 글자 그대로 값으로 넘긴다(화면은 textContent) — app.js 상세는 peerCertRows를 kvTable로', () => {
  const rows = rowsOf({ tls: { sni: null, peer: peer({ subject: 'CN=<img src=x onerror=alert(1)>\nO=‮evil' }) } });
  assert.deepEqual(valueOf(rows, '목적지 인증서 주체'), ['CN=<img src=x onerror=alert(1)>', 'O=‮evil']);
  const app = fs.readFileSync('src/dashboard/public/app.js', 'utf8');
  assert.match(app, /peerCertRows\(f\)/, 'app.js가 peerCertRows를 쓴다');
  assert.doesNotMatch(app, /innerHTML|insertAdjacentHTML|outerHTML/);
});
