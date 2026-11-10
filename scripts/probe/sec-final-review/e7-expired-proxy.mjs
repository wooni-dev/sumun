// SEC 최종 검토 실측 7: 실제 startProxy(복호화, 임시 CA)로 목적지 인증서가 나쁜 사이트를 여러 번 요청해 기록(Flow)의 error·tls를 본다.
// e1에서 expired.badssl.com이 bad-certificate가 아니라 unreachable로 기록된 것이 매번인지, 사이트마다인지 확인한다.
// 사용: node scripts/probe/sec-final-review/e7-expired-proxy.mjs
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import net from 'node:net';
import { startProxy } from '../../../src/proxy/server.ts';
import { loadOrCreateCA } from '../../../src/ca/ca.ts';

const ca = await loadOrCreateCA(path.join(os.tmpdir(), 'sumun-sec-final', 'localappdata-e7', 'sumun', 'ca'));
const flows = [];
const p = await startProxy({ port: 0, tunnel: true, ca, onFlow: (f) => flows.push(f) });

const get = (host) =>
  new Promise((resolve) => {
    const s = net.connect(p.port, '127.0.0.1', () => s.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`));
    s.once('data', (d) => {
      if (!/^HTTP\/1\.1 200/.test(String(d))) return resolve(`CONNECT ${String(d).split('\r\n')[0]}`), s.destroy();
      const t = tls.connect({ socket: s, servername: host, ca: [ca.certPem] }, () => t.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
      let b = '';
      t.on('data', (x) => (b += x));
      t.on('end', () => resolve(b.split('\r\n')[0]));
      t.on('error', (e) => resolve(`TLS 오류 ${e.code}`));
    });
    s.on('error', (e) => resolve(`오류 ${e.code}`));
  });

for (const host of ['expired.badssl.com', 'expired.badssl.com', 'self-signed.badssl.com', 'wrong.host.badssl.com', 'untrusted-root.badssl.com', 'example.com']) {
  const line = await get(host);
  await new Promise((r) => setTimeout(r, 300));
  const f = flows.filter((x) => x.request.method !== 'CONNECT').at(-1);
  console.log(`${host}: 응답 "${line}" / 기록 error=${JSON.stringify(f?.error)} tls=${JSON.stringify({ ...f?.tls, peer: f?.tls?.peer ? '(있음)' : undefined })}`);
}
await p.close();
