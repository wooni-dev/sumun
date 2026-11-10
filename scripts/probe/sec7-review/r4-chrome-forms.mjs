// [SEC-7 검토] 시스템 프록시 문자열의 여러 표기가 실제로 루프백 포트 P로 가는지 Chrome으로 본다(시스템 설정은 바꾸지 않는다).
//   node scripts/probe/sec7-review/r4-chrome-forms.mjs
// Chrome은 Windows 시스템 프록시의 ProxyServer 문자열을 --proxy-server와 같은 규칙으로 해석한다 [추측: Chromium ProxyRules::ParseFromString 공유].
// 그래서 같은 문자열을 --proxy-server로 줘서 "어느 문자열이 P에 닿는가"를 본다. WinINet(다른 앱)의 해석은 다를 수 있다 [추측].
// 리스너는 127.0.0.1·127.0.0.2·::1의 같은 포트(루프백만). 임시 프로필은 %TEMP%\sumun-sec7-review\.
// 옆에 "단순 검사"(문자열에 127.0.0.1:P 또는 localhost:P가 들어 있나)의 판정을 함께 찍어 놓치는 표기를 보인다.
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const TMP = path.join(os.tmpdir(), 'sumun-sec7-review');
fs.mkdirSync(TMP, { recursive: true });

const hits = [];
const mk = (host) =>
  new Promise((res, rej) => {
    const s = net.createServer((sock) => {
      sock.once('data', (d) => {
        hits.push({ host, first: d.subarray(0, 12).toString('latin1').replace(/[^\x20-\x7e]/g, '.') });
        sock.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok');
      });
      sock.on('error', () => {});
    });
    s.once('error', rej);
    s.listen(PORT, host, () => res(s));
  });
// 빈 포트 하나를 받아 세 주소에 함께 연다
const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const PORT = probe.address().port;
await new Promise((r) => probe.close(r));
const servers = [await mk('127.0.0.1'), await mk('127.0.0.2'), await mk('::1')];

const P = PORT;
const P0 = String(P).padStart(6, '0');
const forms = [
  `127.0.0.1:${P}`,
  `localhost:${P}`,
  `LOCALHOST:${P}`,
  `[::1]:${P}`,
  `http://127.0.0.1:${P}`,
  `HTTP://127.0.0.1:${P}`,
  `http=127.0.0.1:${P}`,
  `https=127.0.0.1:${P}`,
  `http=127.0.0.1:${P};https=127.0.0.1:${P}`,
  `socks=127.0.0.1:${P}`,
  `127.1:${P}`,
  `2130706433:${P}`,
  `0x7f.1:${P}`,
  `127.000.000.001:${P}`,
  `127.0.0.1:${P0}`,
  `  127.0.0.1:${P}  `,
  `127.0.0.2:${P}`,
  `[0:0:0:0:0:0:0:1]:${P}`,
  `[::ffff:127.0.0.1]:${P}`,
  `127.0.0.1:${P}:x`,
];
const naive = (s) => s.includes(`127.0.0.1:${P}`) || s.toLowerCase().includes(`localhost:${P}`);

const run = (form, i) =>
  new Promise((r) => {
    const dir = path.join(TMP, `chrome-${i}`);
    execFile(
      CHROME,
      ['--headless=new', `--user-data-dir=${dir}`, `--proxy-server=${form}`, '--no-first-run', '--disable-background-networking', '--timeout=4000', '--dump-dom', 'http://sec7-review.test/'],
      { timeout: 15000, windowsHide: true },
      () => r(),
    );
  });
console.log(`P=${P}`);
for (let i = 0; i < forms.length; i++) {
  hits.length = 0;
  await run(forms[i], i);
  const got = hits.length ? [...new Set(hits.map((h) => `${h.host}(${h.first.slice(0, 8)})`))].join(',') : '닿지 않음';
  console.log(`${JSON.stringify(forms[i].replaceAll(String(P), 'P'))} → Chrome: ${got} | 단순 검사: ${naive(forms[i]) ? '가리킴' : '아님'}`);
}
for (const s of servers) s.close();
fs.rmSync(TMP, { recursive: true, force: true });
