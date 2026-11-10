// [SEC-8 검토] E3e: getPeerX509Certificate()를 한 번 받은 뒤 GC·소켓 닫기·다시 읽기를 해도 그 객체가 멀쩡한가(프로세스가 죽지 않는가)
// 실행: node --expose-gc scripts/probe/sec8-review/e3e-x509-gc.mjs
import tls from 'node:tls';
import { makeCA, makeLeaf } from './lib.mjs';
const ca = makeCA();
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);
const srv = tls.createServer({ cert: leaf.certPem, key: leaf.keyPem }, (s) => s.on('error', () => {}));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const kept = [];
for (let i = 0; i < 200; i++) {
  await new Promise((resolve) => {
    const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem] }, () => {
      kept.push(s.getPeerX509Certificate());
      s.getPeerCertificate();
      s.getPeerX509Certificate();
      s.destroy();
      resolve();
    });
  });
}
for (let k = 0; k < 5; k++) { globalThis.gc(); await new Promise((r) => setTimeout(r, 20)); }
const subjects = new Set(kept.map((x) => x.subject + '|' + x.fingerprint256.slice(0, 8)));
console.log(`200개 연결 뒤 GC 5회: 남긴 X509 객체 ${kept.length}개, 서로 다른 (주체|지문) ${subjects.size}개: ${[...subjects].slice(0, 2).join(', ')}`);
srv.close();
