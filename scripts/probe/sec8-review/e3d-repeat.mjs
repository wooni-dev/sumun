// [SEC-8 검토] E3d: 같은 연결에서 인증서를 두 번 이상 읽으면 비는가(호출 순서별). 시간·티켓이 아니라 "읽은 횟수"가 원인인지 가른다
// 실행: node scripts/probe/sec8-review/e3d-repeat.mjs
import tls from 'node:tls';
import { makeCA, makeLeaf } from './lib.mjs';

const ca = makeCA();
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);
const srv = tls.createServer({ cert: leaf.certPem, key: leaf.keyPem }, (s) => s.on('error', () => {}));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const L = (s) => {
  const p = s.getPeerCertificate();
  return p && p.fingerprint256 ? 'L:ok' : `L:${JSON.stringify(p)}`;
};
const X = (s) => (s.getPeerX509Certificate() ? 'X:ok' : 'X:undefined');
const LT = (s) => {
  const p = s.getPeerCertificate(true);
  return p && p.fingerprint256 ? 'LT:ok' : `LT:${JSON.stringify(p)}`;
};
const seqs = { 'L L L': [L, L, L], 'X X X': [X, X, X], 'L X L': [L, X, L], 'X L X': [X, L, X], 'LT L X': [LT, L, X] };
for (const [name, seq] of Object.entries(seqs)) {
  await new Promise((resolve) => {
    const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem] }, () => {
      console.log(`${name}: ${seq.map((f) => f(s)).join(' → ')}`);
      s.destroy();
      resolve();
    });
  });
}
srv.close();
