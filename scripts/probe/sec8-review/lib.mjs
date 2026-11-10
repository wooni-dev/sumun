// [SEC-8 검토] 실험 도우미: 임시 CA와 이상한 주체를 가진 말단 인증서를 만든다(node-forge). 저장소·Windows 저장소는 건드리지 않는다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';

export const TMP = path.join(os.tmpdir(), 'sumun-sec8-review');
fs.mkdirSync(TMP, { recursive: true });

const { pki, asn1 } = forge;
export const T = { ...asn1.Type, T61STRING: 20 };

function keyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  return { pem, priv: pki.privateKeyFromPem(pem), pub: pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' })) };
}

let serial = 1;
export function makeCA(attrs = [{ name: 'commonName', value: 'sec8 review CA' }]) {
  const k = keyPair();
  const c = pki.createCertificate();
  c.publicKey = k.pub;
  c.serialNumber = '01' + (serial++).toString(16).padStart(6, '0');
  c.validity.notBefore = new Date(Date.now() - 86400000);
  c.validity.notAfter = new Date(Date.now() + 30 * 86400000);
  c.setSubject(attrs);
  c.setIssuer(attrs);
  c.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true }]);
  c.sign(k.priv, forge.md.sha256.create());
  return { cert: c, certPem: pki.certificateToPem(c), keyPem: k.pem, priv: k.priv };
}

// attrs: forge 속성 배열. rawUtf8 = true인 속성은 value를 바이트 그대로 UTF8String 태그로 넣는다(잘못된 UTF-8 실험)
export function makeLeaf(ca, attrs, { notBefore, notAfter, extraSan = [] } = {}) {
  const k = keyPair();
  const c = pki.createCertificate();
  c.publicKey = k.pub;
  c.serialNumber = '02' + (serial++).toString(16).padStart(6, '0');
  c.validity.notBefore = notBefore ?? new Date(Date.now() - 86400000);
  c.validity.notAfter = notAfter ?? new Date(Date.now() + 20 * 86400000);
  c.setSubject(attrs);
  c.setIssuer(ca.cert.subject.attributes);
  c.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }, ...extraSan] },
  ]);
  const orig = forge.util.encodeUtf8;
  if (attrs.some((a) => a.rawUtf8)) forge.util.encodeUtf8 = (s) => s; // 잘못된 UTF-8을 그대로 넣기 위해 잠깐 끈다
  try {
    c.sign(ca.priv, forge.md.sha256.create());
  } finally {
    forge.util.encodeUtf8 = orig;
  }
  return { certPem: pki.certificateToPem(c), keyPem: k.pem };
}

// UTF-16BE 바이트 문자열(BMPString용)
export const bmp = (s) => [...s].map((ch) => { const n = ch.charCodeAt(0); return String.fromCharCode(n >> 8, n & 0xff); }).join('');
