// [SEC-8 검토] E4: 체인
//   a) 목적지가 말단 뒤에 "발급자와 이름이 같은 가짜 중간 인증서"(다른 키, 스스로 서명)를 붙여 보내면, 검증은 성공하는데
//      getPeerCertificate(true).issuerCertificate가 진짜(신뢰한 CA)인가 가짜인가
//   b) 말단 하나가 얼마나 커야 Node 클라이언트가 거절하나(주체 길이 100KB·200KB) — 기록 한 건의 최대 크기를 가늠
// 실행: node scripts/probe/sec8-review/e4-chain.mjs
import tls from 'node:tls';
import { makeCA, makeLeaf } from './lib.mjs';

const ca = makeCA([{ name: 'commonName', value: 'Real Root' }]);
const fake = makeCA([{ name: 'commonName', value: 'Real Root' }]); // 이름만 같고 키가 다른 자체 서명
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);

function connect(certChainPem, keyPem, label) {
  return new Promise((resolve) => {
    let srv;
    try {
      srv = tls.createServer({ cert: certChainPem, key: keyPem }, (s) => s.on('error', () => {}));
    } catch (e) {
      return resolve(console.log(`${label}: 서버가 인증서를 못 읽음 ${e.code}`));
    }
    srv.listen(0, '127.0.0.1', () => {
      const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem], rejectUnauthorized: true }, () => {
        const p = s.getPeerCertificate(true);
        const iss = p.issuerCertificate;
        const realFp = new (await_x509())(ca.certPem).fingerprint256;
        const fakeFp = new (await_x509())(fake.certPem).fingerprint256;
        const which = !iss ? '없음' : iss.fingerprint256 === realFp ? '진짜 CA' : iss.fingerprint256 === fakeFp ? '가짜(목적지가 붙인 것)' : `다른 것 ${iss.fingerprint256.slice(0, 11)}`;
        console.log(`${label}: authorized=${s.authorized} 말단 raw ${p.raw.length}B, issuerCertificate = ${which}, 주체 길이 ${JSON.stringify(p.subject).length}`);
        s.destroy();
        srv.close();
        resolve();
      });
      s.on('error', (e) => {
        console.log(`${label}: 연결 실패 ${e.code ?? e.message.slice(0, 80)}`);
        srv.close();
        resolve();
      });
    });
  });
}
import { X509Certificate } from 'node:crypto';
const await_x509 = () => X509Certificate;

await connect(leaf.certPem, leaf.keyPem, 'a0 말단만');
await connect(leaf.certPem + fake.certPem, leaf.keyPem, 'a1 말단+가짜 중간');
for (const n of [90_000, 120_000, 200_000]) {
  const big = makeLeaf(ca, [{ name: 'commonName', value: 'B'.repeat(n), valueTagClass: 12 }]);
  await connect(big.certPem, big.keyPem, `b 주체 ${n}자`);
}
