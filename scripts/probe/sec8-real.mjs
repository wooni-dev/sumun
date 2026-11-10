// [SEC-8] 실측(E223·E224): 실제 진입점(--decrypt)·실제 HTTPS 사이트·curl·headless Chrome 대시보드로 목적지 인증서 표시를 본다.
// 실행: node scripts/probe/sec8-real.mjs [사이트 URL=https://example.com/]   (저장소 루트에서, 인터넷 필요)
// 프록시는 임시 LOCALAPPDATA로 띄워 임시 CA를 쓴다 — 실제 %LOCALAPPDATA%\sumun과 Windows 인증서 저장소는 건드리지 않는다. 토큰은 출력하지 않는다.
import { spawn, execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { launch, page } from './ui5b-review/cdp.mjs';

const SITE = process.argv[2] ?? 'https://example.com/';
const host = new URL(SITE).hostname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = true;
const check = (cond, label) => {
  console.log(`${cond ? 'OK ' : 'NG '} ${label}`);
  if (!cond) ok = false;
};
const freePort = () =>
  new Promise((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });

// 1. 프록시를 거치지 않은 직접 연결 3번(CDN이면 지문이 다를 수 있다 — F3)
const direct = [];
for (let i = 0; i < 3; i++) {
  direct.push(
    await new Promise((resolve, reject) => {
      const t = tls.connect({ host, port: 443, servername: host }, () => {
        const x = new X509Certificate(t.getPeerCertificate().raw);
        t.destroy();
        resolve({ sha256: x.fingerprint256, issuer: x.issuer, subject: x.subject, san: x.subjectAltName ?? '' });
      });
      t.on('error', reject);
    }),
  );
}
console.log('직접 연결 지문:', [...new Set(direct.map((d) => d.sha256))]);
console.log('직접 연결 발급자:', [...new Set(direct.map((d) => d.issuer))]);

// 2. 실제 진입점(--decrypt, 임시 LOCALAPPDATA)
const local = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-sec8-real-'));
const port = await freePort();
const child = spawn(process.execPath, ['src/index.ts', '--port', String(port), '--decrypt'], { env: { ...process.env, LOCALAPPDATA: local }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => (out += d));
for (let i = 0; i < 100 && !/#t=/.test(out); i++) await sleep(100);
const dashUrl = out.match(/http:\/\/127\.0\.0\.1:\d+\/#t=[A-Za-z0-9_-]+/)?.[0];
check(!!dashUrl, '대시보드 주소를 받음');
const token = dashUrl?.split('#t=')[1];
const dashBase = dashUrl?.split('/#t=')[0];
const caPem = path.join(local, 'sumun', 'ca', 'ca-cert.pem');

let chrome;
try {
  // 3. curl(임시 CA만 믿음)로 사이트
  const status = await new Promise((r) =>
    execFile('curl.exe', ['-s', '-o', 'NUL', '-w', '%{http_code}', '-m', '20', '--ssl-no-revoke', '--cacert', caPem, '-x', `http://127.0.0.1:${port}`, SITE], (_e, so) => r(so)),
  );
  check(status === '200', `curl 상태 ${status}`);
  await sleep(500);

  // 4. 대시보드 API
  const api = async (p) => (await fetch(`${dashBase}${p}`, { headers: { authorization: `Bearer ${token}` } })).text();
  const listText = await api('/api/flows');
  const item = JSON.parse(listText).items.find((s) => s.method === 'GET' && s.target?.host === host); // 터널 안 요청의 url은 원문 경로("/"), 호스트는 target에
  check(!!item, '목록에 HTTPS 기록');
  const detail = JSON.parse(await api(`/api/flows/${item.id}`));
  const p = detail.tls?.peer;
  console.log('상세 tls.peer:', p);
  check(!!p && direct.some((d) => d.issuer === p.issuer), '발급자가 직접 연결과 같음');
  check(!!p && direct.some((d) => d.sha256 === p.sha256), 'SHA-256이 직접 연결 3번 중 하나와 같음');
  check(!!p && !listText.includes(p.sha256), '목록 API에 지문 없음');
  // E224 [탐색]
  const stats = JSON.parse(await api('/api/ping'));
  console.log(`E224 주체 ${p?.subject.length}자, 발급자 ${p?.issuer.length}자, SAN ${p?.san.length}자, truncated=${!!p?.truncated}, ping=${JSON.stringify(stats).slice(0, 200)}`);

  // 5. headless Chrome(프록시 없음)으로 대시보드 상세 화면
  chrome = await launch();
  const d = await page(chrome);
  await chrome.send('Page.navigate', { url: dashUrl }, d.s);
  await sleep(2500);
  const text = await d.eval(
    `(async()=>{const tr=[...document.querySelectorAll('section.list tbody tr')].find(r=>r.children[1]?.textContent==='GET'&&r.children[2]?.textContent.includes(${JSON.stringify(host)}));if(!tr)return 'no-row';tr.click();await new Promise(r=>setTimeout(r,1500));return document.querySelector('.detail').innerText})()`,
  );
  const lines = String(text).split('\n').filter((l) => l.includes('목적지 인증서'));
  console.log('화면의 목적지 인증서 줄:', lines);
  check(lines.some((l) => l.includes('SHA-256') && p && l.includes(p.sha256)), '화면에 SHA-256 행');
  check(lines.some((l) => l.includes('유효 기간') && l.includes('UTC')), '화면에 유효 기간(UTC)');
  check(lines.some((l) => l.includes('발급자')), '화면에 발급자 행');
} finally {
  chrome?.close();
  child.kill();
  await sleep(500);
  fs.rmSync(local, { recursive: true, force: true });
}
console.log(ok ? '결과: 모두 OK' : '결과: NG 있음');
process.exit(ok ? 0 : 1);
