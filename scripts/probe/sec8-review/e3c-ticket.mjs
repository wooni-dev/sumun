// [SEC-8 검토] E3c: 같은 연결에서 TLS 1.3 세션 티켓을 받은 뒤 인증서가 사라지는가. 'session' 리스너(https.Agent가 붙이는 것)가 있을 때와 없을 때, TLS 1.2와 비교
// 실행: node scripts/probe/sec8-review/e3c-ticket.mjs
import tls from 'node:tls';
import { makeCA, makeLeaf } from './lib.mjs';

const ca = makeCA();
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);
const desc = (s) => {
  const p = s.getPeerCertificate();
  const x = process.env.NO_X509 ? null : s.getPeerX509Certificate(); // NO_X509=1이면 부르지 않는다(E3d: 한 번 부르면 그 뒤 비는 것과 가르기 위해)
  return `legacy=${p && p.fingerprint256 ? p.fingerprint256.slice(0, 11) : JSON.stringify(p)} x509=${x ? x.fingerprint256.slice(0, 11) : String(x)}`;
};
for (const maxVersion of ['TLSv1.3', 'TLSv1.2']) {
  for (const listen of [true, false]) {
    const srv = tls.createServer({ cert: leaf.certPem, key: leaf.keyPem, maxVersion }, (s) => {
      s.on('error', () => {});
      s.on('data', () => s.write('pong'));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    await new Promise((resolve) => {
      const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem] });
      let sessions = 0;
      if (listen) s.on('session', () => sessions++);
      s.on('error', () => {});
      s.once('secureConnect', () => {
        const out = [`secureConnect: ${desc(s)}`];
        s.write('ping');
        s.once('data', () => {
          setTimeout(() => {
            out.push(`응답·${process.env.DELAY ?? 200}ms 뒤(session 이벤트 ${listen ? sessions + '회' : '리스너 없음'}): ${desc(s)}`);
            console.log(`${maxVersion} session 리스너 ${listen ? '있음' : '없음'}\n  ${out.join('\n  ')}`);
            s.destroy();
            srv.close();
            resolve();
          }, Number(process.env.DELAY ?? 200));
        });
      });
    });
  }
}
