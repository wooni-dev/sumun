// [SEC 마무리 검토] S4: CA 파일·발급 범위·목적지 인증서 검증.
//  a) 임시 LOCALAPPDATA(%TEMP%\sumun-sec-review\lad)에서 실제 진입점(--decrypt)이 만든 CA 파일의 ACL(icacls)과 인증서 모양(이름 제약·기간)
//  b) issueCert가 어떤 이름에 말단을 발급하는가(공개 도메인·IP·localhost·punycode)
//  c) 목적지 검증이 환경 변수 NODE_EXTRA_CA_CERTS로 넓어지는가 — "가짜 CA"로 서명한 로컬 HTTPS 목적지(localhost)를 프록시가 믿는지
//  d) 목적지 신뢰 목록(Node 내장)에 브라우저가 이미 믿지 않는 루트가 남아 있는지(이름만 본다)
// 실제 %LOCALAPPDATA%\sumun\ca는 건드리지 않는다. Windows 인증서 저장소를 바꾸지 않는다. 외부 네트워크로 나가지 않는다.
// 실행: node scripts/probe/sec-review/s4-ca-upstream.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import forge from 'node-forge';
import { loadOrCreateCA, issueCert } from '../../../src/ca/ca.ts';
import { log, sleep, freePort, ROOT } from '../ui-final-review/_env.mjs';

const BASE = path.join(os.tmpdir(), 'sumun-sec-review');
fs.rmSync(BASE, { recursive: true, force: true });
const LAD = path.join(BASE, 'lad');
fs.mkdirSync(LAD, { recursive: true });

// --- c) 준비: 가짜 CA와 그 CA가 서명한 localhost 인증서로 로컬 HTTPS 목적지
const evil = await loadOrCreateCA(path.join(BASE, 'evil-ca'), { onWarning: () => {} });
const leaf = await issueCert(evil, ['localhost']);
const evilPem = path.join(BASE, 'evil-ca.pem');
fs.writeFileSync(evilPem, evil.certPem);
const up = https.createServer({ cert: leaf.certPem, key: leaf.keyPem }, (req, res) => (res.writeHead(200, { 'content-type': 'text/plain' }), res.end('UPSTREAM-TRUSTED')));
await new Promise<void>((r) => up.listen(0, '127.0.0.1', () => r()));
const upPort = (up.address() as net.AddressInfo).port;

async function runApp(extraEnv: Record<string, string>) {
  const port = await freePort();
  const child = spawn(process.execPath, ['src/index.ts', '--port', String(port), '--decrypt', '--no-dashboard'], { cwd: ROOT, env: { ...process.env, LOCALAPPDATA: LAD, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => (out += c));
  child.stderr.on('data', (c) => (out += c));
  for (let i = 0; i < 150 && !/복호화를 켰습니다/.test(out) && child.exitCode === null; i++) await sleep(100);
  return { port, out: () => out, stop: async () => (child.kill(), await sleep(300)) };
}

// 프록시에 CONNECT localhost:<목적지> → 임시 sumun CA를 믿고 TLS → GET /
function viaProxy(port: number, caPem: string): Promise<string> {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT localhost:${upPort} HTTP/1.1\r\nHost: localhost:${upPort}\r\n\r\n`));
    s.once('data', (d) => {
      if (!String(d).startsWith('HTTP/1.1 200')) return resolve(`CONNECT ${String(d).split('\r\n')[0]}`);
      const t = tls.connect({ socket: s, servername: 'localhost', ca: caPem }, () => t.write(`GET / HTTP/1.1\r\nHost: localhost:${upPort}\r\nConnection: close\r\n\r\n`));
      let b = '';
      t.on('data', (x) => (b += x));
      t.on('close', () => resolve(b.split('\r\n')[0] + ' | ' + b.split('\r\n\r\n').slice(1).join('').trim().slice(0, 80)));
      t.on('error', (e) => resolve(`tls error ${e.message}`));
    });
    s.on('error', (e) => resolve(`error ${e.message}`));
    s.setTimeout(8000, () => (s.destroy(), resolve('timeout')));
  });
}

try {
  // a) 진입점이 만든 CA 파일
  const app1 = await runApp({});
  const caDir = path.join(LAD, 'sumun', 'ca');
  const certPem = fs.readFileSync(path.join(caDir, 'ca-cert.pem'), 'utf8'); // 임시로 만든 CA(실제 CA 아님)
  const icacls = (p: string) => execFileSync('C:\\Windows\\System32\\icacls.exe', [p], { encoding: 'latin1' }).split(/\r?\n/).filter((l) => l.trim() && !/Successfully/.test(l)).map((l) => l.replace(p, '').trim());
  log('acl', { dir: icacls(caDir), key: icacls(path.join(caDir, 'ca-key.pem')), cert: icacls(path.join(caDir, 'ca-cert.pem')) });
  const fc = forge.pki.certificateFromPem(certPem);
  const x = new crypto.X509Certificate(certPem);
  log('root-shape', { subject: x.subject, days: Math.round((Date.parse(x.validTo) - Date.parse(x.validFrom)) / 86400000), nameConstraints: !!fc.getExtension('nameConstraints'), eku: x.keyUsage, crlOrOcsp: !!fc.getExtension('cRLDistributionPoints') || !!fc.getExtension('authorityInfoAccess') });
  log('startup-line', app1.out().split('\n').filter((l) => /CA/.test(l)).map((l) => l.replace(LAD, '<LAD>')));

  // c) 기본 실행: 가짜 CA로 서명한 목적지 → 믿지 않아야 정상
  log('upstream-default', await viaProxy(app1.port, certPem));
  await app1.stop();
  // c) NODE_EXTRA_CA_CERTS=가짜 CA
  const app2 = await runApp({ NODE_EXTRA_CA_CERTS: evilPem });
  log('upstream-NODE_EXTRA_CA_CERTS', await viaProxy(app2.port, certPem));
  await app2.stop();
  // c) NODE_OPTIONS=--use-system-ca (Windows 저장소를 쓰게 하는 옵션 — 사용자 Root에 sumun CA가 있으면 그것도 믿게 될 수 있다)
  const app3 = await runApp({ NODE_OPTIONS: '--use-system-ca' });
  log('upstream-use-system-ca(evil CA not in store)', await viaProxy(app3.port, certPem));
  await app3.stop();
  // c) NODE_TLS_REJECT_UNAUTHORIZED=0 (코드가 rejectUnauthorized를 명시 — 회귀 확인)
  const app4 = await runApp({ NODE_TLS_REJECT_UNAUTHORIZED: '0' });
  log('upstream-NODE_TLS_REJECT_UNAUTHORIZED=0', await viaProxy(app4.port, certPem));
  await app4.stop();

  // b) 말단을 어떤 이름에 발급하는가(이 코드가 내 줄 수 있는 범위 — 키가 새면 범위는 무제한)
  const names = ['accounts.google.com', 'www.kbstar.com', 'login.microsoftonline.com', 'co.uk', 'localhost', '127.0.0.1', '::1', 'xn--80ak6aa92e.com', 'wpad', '*.example.com', 'update.microsoft.com'];
  const issued: Record<string, string> = {};
  for (const n of names) {
    try {
      const c = await issueCert(evil, [n]);
      const lx = new crypto.X509Certificate(c.certPem);
      issued[n] = `발급 ${Math.round((Date.parse(lx.validTo) - Date.now()) / 86400000)}일`;
    } catch (e) {
      issued[n] = `거부 ${(e as { code?: string }).code}`;
    }
  }
  log('issue', issued);

  // d) Node 내장 루트(목적지 신뢰 목록의 바탕) 중 이름으로 찾은 것
  const subjects = tls.rootCertificates.map((p) => new crypto.X509Certificate(p).subject.split('\n').find((l) => l.startsWith('CN=') || l.startsWith('OU=')) ?? '?');
  log('node-roots', { count: subjects.length, process: process.version, matches: subjects.filter((s) => /Entrust|Chunghwa|HiPKI|ePKI|NetLock|Camerfirma|e-commerce monitoring|AffirmTrust/i.test(s)) });
} finally {
  up.closeAllConnections();
  up.close();
  await sleep(200);
  fs.rmSync(BASE, { recursive: true, force: true });
  log('cleanup', !fs.existsSync(BASE));
}
