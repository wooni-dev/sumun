// [SEC-8 검토] E1: 목적지가 마음대로 정한 주체 글자를 Node가 어떻게 돌려주나(검증 성공한 연결에서).
// 실행: node scripts/probe/sec8-review/e1-names.mjs
import tls from 'node:tls';
import util from 'node:util';
import { makeCA, makeLeaf, T, bmp } from './lib.mjs';

const ca = makeCA();
const long = 'A'.repeat(60000);
const cases = {
  html: [{ name: 'commonName', value: '<img src=x onerror=alert(1)>', valueTagClass: T.UTF8 }],
  newline: [{ name: 'commonName', value: 'evil.test\nO=Google Trust Services', valueTagClass: T.UTF8 }],
  commaEq: [{ name: 'commonName', value: 'evil.test, O=Google Trust Services', valueTagClass: T.UTF8 }],
  bidi: [{ name: 'commonName', value: 'moc.elgoog‮evil', valueTagClass: T.UTF8 }],
  homoglyph: [{ name: 'organizationName', value: 'Gооgle LLC', valueTagClass: T.UTF8 }],
  dupes: [
    { name: 'commonName', value: 'a.test' },
    { name: 'commonName', value: 'b.test' },
    { name: 'organizationalUnitName', value: 'x' },
    { name: 'organizationalUnitName', value: 'y' },
    { name: 'organizationalUnitName', value: 'z' },
  ],
  commaInValue: [{ name: 'commonName', value: 'a.test,b.test', valueTagClass: T.UTF8 }],
  bmpKorean: [{ name: 'organizationName', value: bmp('구글 주식회사'), valueTagClass: T.BMPSTRING }],
  t61latin1: [{ name: 'organizationName', value: 'Caf\xe9', valueTagClass: T.T61STRING }],
  badUtf8: [{ name: 'organizationName', value: 'ab\xff\xfe\xc0cd', valueTagClass: T.UTF8, rawUtf8: true }],
  nul: [{ name: 'commonName', value: 'good.test\u0000.evil', valueTagClass: T.UTF8 }],
  unknownOid: [{ type: '1.2.3.4.5', value: 'whatever', valueTagClass: T.UTF8 }, { name: 'commonName', value: 'x.test' }],
  protoLike: [{ type: '2.5.4.3', value: '__proto__', valueTagClass: T.UTF8 }],
  empty: [],
  longCN: [{ name: 'commonName', value: long, valueTagClass: T.UTF8 }],
  manyOU: Array.from({ length: 2000 }, (_, i) => ({ name: 'organizationalUnitName', value: `ou${i}` })),
};

function probe(name, attrs) {
  return new Promise((resolve) => {
    let leaf;
    try {
      leaf = makeLeaf(ca, attrs);
    } catch (e) {
      return resolve(console.log(`## ${name}: 인증서 만들기 실패 ${e.message}`));
    }
    let srv;
    try {
      srv = tls.createServer({ cert: leaf.certPem, key: leaf.keyPem }, (s) => s.end());
    } catch (e) {
      return resolve(console.log(`## ${name}: Node(OpenSSL)가 인증서를 읽지 못함 ${e.code}`));
    }
    srv.listen(0, '127.0.0.1', () => {
      const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem], rejectUnauthorized: true });
      s.on('secureConnect', () => {
        const p = s.getPeerCertificate();
        const x = s.getPeerX509Certificate();
        const subj = p.subject;
        const show = (v) => (typeof v === 'string' && v.length > 200 ? `${JSON.stringify(v.slice(0, 80))}…(${v.length}자)` : JSON.stringify(v));
        console.log(`## ${name}: authorized=${s.authorized} rawLen=${p.raw?.length}`);
        console.log(`  legacy.subject proto=${Object.getPrototypeOf(subj) === null ? 'null' : 'Object'} keys=${JSON.stringify(Object.keys(subj ?? {}).slice(0, 5))}${Object.keys(subj ?? {}).length > 5 ? '…' : ''}`);
        for (const [k, v] of Object.entries(subj ?? {}).slice(0, 4)) console.log(`    ${k} = ${Array.isArray(v) ? `Array(${v.length}) ${show(v.slice(0, 3))}` : show(v)}`);
        console.log(`  X509.subject = ${show(x.subject)}`);
        console.log(`  String(legacy.subject.CN) = ${show(subj && subj.CN !== undefined ? String(subj.CN) : undefined)}`);
        console.log(`  fp256=${p.fingerprint256.slice(0, 23)}… valid_to=${JSON.stringify(p.valid_to)} validToDate=${x.validToDate?.toISOString?.()}`);
        s.destroy();
        srv.close();
        resolve();
      });
      s.on('error', (e) => {
        console.log(`## ${name}: 연결 오류 ${e.code} ${e.message.slice(0, 120)}`);
        srv.close();
        resolve();
      });
    });
  });
}

for (const [n, a] of Object.entries(cases)) await probe(n, a);
console.log(util.format('Node %s', process.version));
