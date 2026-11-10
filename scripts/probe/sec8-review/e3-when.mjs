// [SEC-8 검토] E3: 프록시와 같은 방식(https.request, agent:false, 검증 켬)에서 인증서를 언제 읽을 수 있나.
//   a) 'response' 때 / 응답이 끝나고 소켓이 닫힌 뒤
//   b) TLS는 성공했는데 HTTP가 깨진 응답(HPE)·응답 없이 끊김일 때 — 'error'에서 읽을 수 있나
//   c) TLS 1.3·1.2 세션 재개(session 옵션)일 때 getPeerCertificate가 비는가
//   d) getPeerCertificate()와 getPeerX509Certificate()의 시간(요청마다 해석하는 비용)
// 실행: node scripts/probe/sec8-review/e3-when.mjs
import https from 'node:https';
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { makeCA, makeLeaf } from './lib.mjs';

const ca = makeCA();
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);
const fpOf = (s) => {
  try {
    const p = s.getPeerCertificate();
    return p && p.fingerprint256 ? p.fingerprint256.slice(0, 11) : JSON.stringify(p);
  } catch (e) {
    return `throw ${e.code ?? e.message}`;
  }
};

// mode: ok = 정상 응답, garbage = TLS 뒤 깨진 HTTP, hang = TLS 뒤 아무것도 안 보냄, close = TLS 뒤 바로 끊음
function server(mode, opts = {}) {
  return new Promise((r) => {
    const srv = tls.createServer({ cert: leaf.certPem, key: leaf.keyPem, ...opts }, (s) => {
      s.on('error', () => {});
      s.once('data', () => {
        if (mode === 'ok') s.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok');
        else if (mode === 'garbage') s.end('NOT HTTP AT ALL\r\n\r\n');
        else if (mode === 'close') s.destroy();
      });
    });
    srv.listen(0, '127.0.0.1', () => r(srv));
  });
}

function request(port, extra = {}) {
  return new Promise((resolve) => {
    const log = [];
    let sock;
    const req = https.request({ host: '127.0.0.1', port, servername: 'localhost', ca: [ca.certPem], rejectUnauthorized: true, agent: false, path: '/', timeout: 500, ...extra });
    req.once('socket', (s) => {
      sock = s;
      s.once('secureConnect', () => log.push(`secureConnect:${fpOf(s)} sessionReused=${s.isSessionReused()}`));
      s.once('close', () => log.push(`socketClose:${fpOf(s)}`));
    });
    req.on('response', (res) => {
      log.push(`response:${fpOf(res.socket)}`);
      res.resume();
      res.on('end', () => log.push(`end:${fpOf(sock)}`));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('t'), { code: 'TIMEOUT' })));
    req.on('error', (e) => log.push(`error(${e.code}):${fpOf(sock)}`));
    req.on('close', () => setTimeout(() => resolve({ log, session: sock?.getSession?.() }), 30));
    req.end();
  });
}

for (const mode of ['ok', 'garbage', 'close', 'hang']) {
  const srv = await server(mode);
  const { log } = await request(srv.address().port);
  console.log(`[b] ${mode}: ${log.join(' | ')}`);
  srv.close();
}

for (const maxVersion of ['TLSv1.3', 'TLSv1.2']) {
  const srv = await server('ok', { maxVersion });
  const port = srv.address().port;
  // TLS 1.3은 세션 티켓이 응답 뒤에 오므로 'session' 이벤트로 받는다
  const first = await new Promise((resolve) => {
    let session;
    const s = tls.connect({ host: '127.0.0.1', port, servername: 'localhost', ca: [ca.certPem] }, () => s.write('GET / HTTP/1.1\r\nhost: x\r\n\r\n'));
    s.on('session', (x) => (session = x));
    s.on('data', () => {});
    s.on('close', () => resolve(session));
  });
  const { log } = await request(port, { session: first });
  console.log(`[c] ${maxVersion} 재개 시도(session ${first ? first.length + 'B' : '없음'}): ${log.join(' | ')}`);
  srv.close();
}

// d) 비용
{
  const srv = await server('hang');
  const s = await new Promise((r) => {
    const c = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem] }, () => r(c));
  });
  const N = 5000;
  let t = performance.now();
  for (let i = 0; i < N; i++) s.getPeerCertificate();
  const legacy = ((performance.now() - t) * 1000) / N;
  t = performance.now();
  for (let i = 0; i < N; i++) {
    const x = new X509Certificate(s.getPeerCertificate().raw); // getPeerX509Certificate()는 연결마다 한 번만 값을 준다(E3d)
    void x.subject, x.issuer, x.fingerprint256, x.validFrom, x.validTo;
  }
  const x509 = ((performance.now() - t) * 1000) / N;
  t = performance.now();
  for (let i = 0; i < N; i++) s.getPeerCertificate(true);
  const chain = ((performance.now() - t) * 1000) / N;
  console.log(`[d] 1회 평균: getPeerCertificate() ${legacy.toFixed(1)}µs, new X509Certificate(raw)+5속성 ${x509.toFixed(1)}µs, getPeerCertificate(true) ${chain.toFixed(1)}µs`);
  s.destroy();
  srv.close();
}
