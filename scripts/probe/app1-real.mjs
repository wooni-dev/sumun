// [APP-1] E515(O31) 실제 클라이언트 실측. 이번 빌드 앱을 WebDriver로 켜고 실제 curl로
//  ① X-Mark 헤더·본문 표식 요청의 줄을 클릭 → 상세에 둘 다 ② 1MiB 임의 바이트 응답의 상세가 2초 안에 16진 ③ 거절 줄(origin-form 400)은 "상세 없음"
// 실행: node scripts/probe/app1-real.mjs
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, curl } from '../../test/core/_app.mjs';

const exe = build();
const rand = crypto.randomBytes(1024 * 1024);
const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => (req.url === '/rand' ? res.end(rand) : res.end('body-mark-real'))); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;
const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const P = await freePort();
const app = await launchApp(exe, String(P));
const detail = () => app.script('const e = document.querySelector("[data-detail]"); return e ? e.textContent : "";');
const pick = (n) => app.script(`const e = [...document.querySelectorAll('[data-flow]')].find((r) => r.textContent.includes(${JSON.stringify(n)})); if (!e) return false; e.click(); return true;`);
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  await curl(['-x', `http://127.0.0.1:${P}`, '-H', 'X-Mark: real-app1', `http://127.0.0.1:${D}/mark`]);
  await curl(['-x', `http://127.0.0.1:${P}`, `http://127.0.0.1:${D}/rand`]);
  await new Promise((res) => { const k = net.connect({ host: '127.0.0.1', port: P }); k.on('connect', () => k.write('GET /nope HTTP/1.1\r\nHost: a\r\n\r\n')); k.on('close', res); k.on('error', res); k.resume(); });
  await waitFor(async () => { const r = await app.rows(); return ['/mark', '/rand', '/nope'].every((p) => r.some((t) => t.includes(p))); }, 5000, '세 줄');
  await pick('/mark');
  let t1 = '';
  await waitFor(async () => { t1 = await detail(); return t1.includes('real-app1') && t1.includes('body-mark-real'); }, 5000, '상세').catch(() => {});
  check('① 헤더·본문', t1.includes('X-Mark') && t1.includes('real-app1') && t1.includes('body-mark-real'), `상세 앞 160자 "${t1.slice(0, 160)}"`);
  const t0 = Date.now();
  await pick('/rand');
  let mode = null;
  await waitFor(async () => { mode = await app.script('const b = document.querySelector(\'[data-detail-body="resp"]\'); return b ? b.dataset.mode : null;'); return mode === 'hex'; }, 5000, '16진').catch(() => {});
  const ms = Date.now() - t0;
  check('② 1MiB 임의 바이트', mode === 'hex' && ms <= 2000, `모드 ${mode}, ${ms}ms`);
  await pick('/nope');
  let t3 = '';
  await waitFor(async () => { t3 = await detail(); return t3.includes('상세 없음'); }, 5000, '상세 없음').catch(() => {});
  check('③ 거절 줄', t3.includes('상세 없음'), `상세 "${t3.slice(0, 120)}"`);
} finally {
  srv.closeAllConnections(); srv.close();
  await app.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
