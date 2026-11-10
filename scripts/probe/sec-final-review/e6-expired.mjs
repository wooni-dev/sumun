// SEC 최종 검토 실측 6: 복호화 중 목적지 인증서가 만료(expired.badssl.com)일 때 기록이 unreachable로 남은 원인 찾기.
// server.ts의 목적지 https.request와 같은 옵션(검사한 주소만 돌려주는 lookup, autoSelectFamily: true, rejectUnauthorized: true)으로
// 직접 요청해서 'error'의 code와 소켓 authorizationError를 본다. autoSelectFamily를 끈 경우와 비교한다.
// 사용: node scripts/probe/sec-final-review/e6-expired.mjs [이름]
import https from 'node:https';
import tls from 'node:tls';
import dns from 'node:dns';
import net from 'node:net';

const host = process.argv[2] ?? 'expired.badssl.com';
const addrs = (await dns.promises.lookup(host, { all: true })).map((a) => ({ address: a.address, family: a.family }));
console.log(`주소: ${addrs.map((a) => a.address).join(', ')}`);
for (const autoSelectFamily of [true, false]) {
  await new Promise((done) => {
    let sock;
    const r = https.request({
      host,
      lookup: (_h, opts, cb) => (opts?.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family)),
      autoSelectFamily,
      port: 443,
      servername: host,
      checkServerIdentity: (_h, cert) => tls.checkServerIdentity(host, cert),
      ca: [...tls.rootCertificates],
      rejectUnauthorized: true,
      ALPNProtocols: ['http/1.1'],
      path: '/',
      agent: false,
    });
    r.once('socket', (s) => (sock = s));
    r.on('response', (res) => (console.log(`autoSelectFamily=${autoSelectFamily}: 응답 ${res.statusCode}`), res.resume(), done()));
    r.on('error', (e) => {
      console.log(`autoSelectFamily=${autoSelectFamily}: error code=${e.code} name=${e.name} msg=${e.message.slice(0, 80)} authorizationError=${sock?.authorizationError ?? '(없음)'} 소켓이 TLSSocket=${sock instanceof tls.TLSSocket}`);
      done();
    });
    r.setTimeout(15000, () => r.destroy(new Error('timeout')));
    r.end();
  });
}
void net;
