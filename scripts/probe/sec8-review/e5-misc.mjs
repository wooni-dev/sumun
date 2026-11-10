// [SEC-8 검토] E5: (a) 다중 값 RDN(CN=a+O=b)을 Node가 어떻게 보이나(openssl로 만든 자체 서명 — TLS 없이 X509Certificate로)
//                 (b) 이름 검사(checkServerIdentity)가 실패하면 'secureConnect'가 오는가(실패한 연결의 인증서가 "성공"으로 기록될 수 있나)
//                 (c) 유효 기간 문자열 모양과 시간대, fingerprint256 모양
// 실행: node scripts/probe/sec8-review/e5-misc.mjs   (openssl이 PATH에 있어야 함 — Git Bash의 openssl)
import { execFileSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { TMP, makeCA, makeLeaf } from './lib.mjs';

const key = path.join(TMP, 'mv.key');
const crt = path.join(TMP, 'mv.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', crt, '-days', '1', '-multivalue-rdn', '-subj', '/CN=a.test+O=Google LLC/OU=x'], { stdio: 'ignore' });
const x = new X509Certificate(fs.readFileSync(crt));
console.log(`(a) X509.subject=${JSON.stringify(x.subject)} legacy.subject=${JSON.stringify(x.toLegacyObject().subject)}`);

const ca = makeCA();
const leaf = makeLeaf(ca, [{ name: 'commonName', value: 'localhost' }]);
const srv = tls.createServer({ cert: leaf.certPem, key: leaf.keyPem }, (s) => s.on('error', () => {}));
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
await new Promise((resolve) => {
  let secure = false;
  const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'other.test', ca: [ca.certPem], rejectUnauthorized: true, checkServerIdentity: (_h, c) => tls.checkServerIdentity('other.test', c) });
  s.on('secureConnect', () => (secure = true));
  s.on('error', (e) => console.log(`(b) 이름 불일치: error ${e.code}, secureConnect 옴=${secure}`));
  s.on('close', resolve);
});
await new Promise((resolve) => {
  const s = tls.connect({ host: '127.0.0.1', port: srv.address().port, servername: 'localhost', ca: [ca.certPem] }, () => {
    const p = s.getPeerCertificate();
    const own = createHash('sha256').update(p.raw).digest('hex');
    console.log(`(c) valid_from=${JSON.stringify(p.valid_from)} valid_to=${JSON.stringify(p.valid_to)} Date.parse(valid_to)=${new Date(Date.parse(p.valid_to)).toISOString()}`);
    console.log(`    fingerprint256=${p.fingerprint256} (${p.fingerprint256.length}자) — raw의 sha256 hex와 같음=${p.fingerprint256.replace(/:/g, '').toLowerCase() === own}`);
    console.log(`    serialNumber=${p.serialNumber} subjectaltname=${JSON.stringify(p.subjectaltname)}`);
    s.destroy();
    resolve();
  });
});
srv.close();
