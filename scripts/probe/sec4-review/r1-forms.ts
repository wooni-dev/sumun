// [SEC-4 검토] 주소·이름 표기 실험(읽기·루프백만). 외부 요청 없음, DNS는 주입 lookup.
// 실행: node scripts/probe/sec4-review/r1-forms.ts
// 1) 평문: WHATWG URL이 이름을 어떻게 정규화하는가(플레인 경로의 hostname)
// 2) CONNECT: parseConnectTarget이 무엇을 받는가(host 글자)
// 3) Node net.isIP와 기존 isSelfAddress가 범위 ID·여러 표기를 어떻게 보나
// 4) Windows에서 어떤 주소 표기가 127.0.0.1·::1 리스너에 닿는가(루프백 주소만 시도)
// 5) 이 PC의 인터페이스에 공인(전역) IPv6/IPv4가 있는가(주소 값은 출력하지 않음)
import net from 'node:net';
import os from 'node:os';
import { parseConnectTarget, isSelfAddress } from '../../../src/tls/tunnel.ts';

const out = (k: string, v: unknown) => console.log(`${k.padEnd(34)} → ${typeof v === 'string' ? v : JSON.stringify(v)}`);

console.log('## 1) 평문 URL hostname 정규화');
for (const h of [
  'LOCALHOST', 'localhost.', 'localhost%2e', 'localhost%2E%2E', 'ｌｏｃａｌｈｏｓｔ', 'a.localhost.', 'x.localhost.evil.com',
  'localhost.evil.com', 'evil-localhost', 'xn--localhost', 'LoCaLhOsT。', 'local­host', '①②⑦.0.0.1', '127.1', '0', '0x7f.1',
  '127.0.0.1.', '[::ffff:127.0.0.1]', '[0:0:0:0:0:ffff:7f00:1]', '[::127.0.0.1]', '[fe80::1%25eth0]', '[fc00::1]', '[64:ff9b::7f00:1]',
  '10.0.0.1.nip.io', '1.2.3.4.5', 'evil.com.127.0.0.1', 'evil.0x7f', 'bücher.example', 'xn--bcher-kva.example',
]) {
  try {
    out(h, new URL(`http://${h}:8000/`).hostname);
  } catch (e) {
    out(h, `URL 오류(${(e as Error).message})`);
  }
}

console.log('\n## 2) CONNECT 대상 해석');
for (const t of [
  'LOCALHOST.:443', 'localhost..:443', 'a.localhost.:443', 'x.localhost.evil.com:443', '127.0.0.1.:443', '127.000.0.1:443', '[::ffff:127.0.0.1]:443',
  '[::FFFF:7F00:1]:443', '[::127.0.0.1]:443', '[fe80::1%eth0]:443', '[fe80::1]:443', '0.0.0.0:443', '[::]:443', 'xn--localhost:443', '10.0.0.1.nip.io:443',
]) out(t, parseConnectTarget(t));

console.log('\n## 3) isIP·isSelfAddress (기존 함수) — 범위 ID');
for (const a of ['fe80::1%12', 'fe80::1%eth0', '::ffff:127.0.0.1', '::127.0.0.1', '::ffff:0:127.0.0.1', '0.1.2.3', '127.0.0.1.']) {
  let self: string;
  try {
    self = String(isSelfAddress(a));
  } catch (e) {
    self = `예외: ${(e as Error).constructor.name} ${(e as Error).message}`;
  }
  out(a, { isIP: net.isIP(a), isSelfAddress: self });
}

console.log('\n## 4) 루프백 리스너에 닿는 표기(Windows)');
const listen = (host: string) =>
  new Promise<net.Server>((r, j) => {
    const s = net.createServer((c) => c.end('HIT'));
    s.once('error', j);
    s.listen(0, host, () => r(s));
  });
const tryConnect = (host: string, port: number) =>
  new Promise<string>((resolve) => {
    const s = net.connect({ host, port });
    let buf = '';
    s.on('data', (d) => (buf += d));
    s.on('end', () => resolve(buf || 'connected'));
    s.on('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'ERR'));
    s.setTimeout(1500, () => (s.destroy(), resolve('timeout')));
  });
const v4 = await listen('127.0.0.1');
const v6 = await listen('::1');
const p4 = (v4.address() as net.AddressInfo).port;
const p6 = (v6.address() as net.AddressInfo).port;
for (const h of ['0.0.0.0', '::ffff:127.0.0.1', '::ffff:0.0.0.0', '::127.0.0.1', '::ffff:0:127.0.0.1', '127.0.0.2']) out(`127.0.0.1 리스너 ← ${h}`, await tryConnect(h, p4));
for (const h of ['::', '::ffff:0:0', '0.0.0.0']) out(`::1 리스너 ← ${h}`, await tryConnect(h, p6));
v4.close();
v6.close();

console.log('\n## 5) 이 PC 인터페이스의 주소 종류(값은 숨김)');
const kinds: Record<string, number> = {};
for (const list of Object.values(os.networkInterfaces())) {
  for (const i of list ?? []) {
    const a = i.address.toLowerCase();
    const k = i.family === 'IPv6'
      ? a === '::1' ? 'v6 loopback' : a.startsWith('fe80') ? 'v6 link-local(fe80, 범위 ID 있음)' : /^f[cd]/.test(a) ? 'v6 ULA(fc00::/7)' : /^2001:0?:/.test(a) ? 'v6 Teredo(2001::/32)' : /^[23]/.test(a) ? 'v6 전역(공인)' : 'v6 기타'
      : a.startsWith('127.') ? 'v4 loopback' : /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) ? 'v4 사설' : a.startsWith('169.254.') ? 'v4 link-local' : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a) ? 'v4 CGNAT(100.64/10)' : 'v4 공인/기타';
    kinds[k] = (kinds[k] ?? 0) + 1;
  }
}
out('인터페이스 주소 종류', kinds);
