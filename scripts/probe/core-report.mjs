// [CORE 보고서] O52 실행 증거: CORE-T 흐름의 경로마다 실제 클라이언트(curl.exe)로 한 번씩 잰다. 이번 빌드 앱을 WebDriver로 켠다.
//  ① 평문 POST(Cookie·본문) → 200·목적지 1회·via: 1.1 sumun, 창 줄(본문 크기 포함)
//  ② CONNECT 터널(curl -p) → 200, 창 줄에 CONNECT 대상·크기
//  ③ [::1]:P를 남이 열기 → EADDRINUSE, curl -x http://localhost:P → 200
//  ④ http://lvh.me:D/ → 403·목적지 연결 0·창 줄에 rebind, http://app.localhost:D/ → 200
//  ⑤ 이상한 입력(latin1 헤더, 아주 큰 Content-Length) 뒤 curl 200, 켜짐
//  ⑥ 기록 멈춤 버튼 → curl 200·줄 그대로, 다시 누르면 새 줄
//  ⑦ 남이 [::1]:Q를 먼저 잡은 채 --port=Q → 상태 꺼짐, curl -x 127.0.0.1:Q 연결 실패
// 실행: node scripts/probe/core-report.mjs   (127.0.0.1·::1만 연다. 시스템 프록시·hosts는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, connectResult, sleep } from '../../test/core/_app.mjs';

const exe = build();
const seen = [];
let conns = 0;
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => { seen.push({ url: req.url, via: req.headers.via, cookie: req.headers.cookie, body }); res.end(`dest:${req.url}`); });
});
srv.on('connection', () => { conns++; });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;

function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '15', '-o', '-', '-w', '\n%{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => { const i = out.lastIndexOf('\n'); res({ code: out.slice(i + 1).trim(), body: out.slice(0, i) }); });
  });
}
function raw(port, bytes) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(out));
    k.on('close', () => res(out));
    k.on('connect', () => k.write(bytes));
    setTimeout(() => k.destroy(), 3000);
  });
}
const listenV6 = (port) => new Promise((res) => { const s = net.createServer(); s.once('error', (e) => res([e.code, null])); s.listen({ host: '::1', port, exclusive: true }, () => res(['listening', s])); });
const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const row = async (app, pred, ms = 5000) => { let r = ''; await waitFor(async () => { r = (await app.rows()).find(pred) ?? ''; return r; }, ms, '줄').catch(() => {}); return r; };

const P = await freePort();
const app = await launchApp(exe, String(P));
const x = `http://127.0.0.1:${P}`;
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  console.log(`상태: ${await app.state()}`);
  // ①
  const r1 = await curl(['-x', x, '-H', 'Cookie: sid=report', '--data-binary', 'hello-sumun', `http://127.0.0.1:${D}/submit?x=1`]);
  const s1 = seen.find((q) => q.url === '/submit?x=1');
  const l1 = await row(app, (t) => t.includes('/submit?x=1') && t.includes('응답'));
  check('① 평문 POST', r1.code === '200' && seen.filter((q) => q.url === '/submit?x=1').length === 1 && s1?.via === '1.1 sumun' && s1?.body === 'hello-sumun' && l1.includes('200'), `curl ${r1.code} "${r1.body}", 목적지 via "${s1?.via}" 본문 "${s1?.body}", 창 "${l1}"`);
  // ②
  const r2 = await curl(['-x', x, '-p', `http://127.0.0.1:${D}/through-tunnel`]);
  const l2 = await row(app, (t) => t.startsWith('CONNECT') && t.includes('↑'));
  check('② CONNECT 터널', r2.code === '200' && r2.body === 'dest:/through-tunnel' && l2.includes(`127.0.0.1:${D}`), `curl -p ${r2.code} "${r2.body}", 창 "${l2}"`);
  // ③
  const [v6] = await listenV6(P);
  const r3 = await curl(['-x', `http://localhost:${P}`, `http://127.0.0.1:${D}/via-localhost`]);
  check('③ ::1 함께 차지', v6 === 'EADDRINUSE' && r3.code === '200', `남의 [::1]:${P} listen → ${v6}, curl -x localhost → ${r3.code} "${r3.body}"`);
  // ④
  const lv = await dns.lookup('lvh.me').catch((e) => ({ address: e.code }));
  const c0 = conns;
  const r4 = await curl(['-x', x, `http://lvh.me:${D}/rebind`]);
  const l4 = await row(app, (t) => t.includes('lvh.me') && t.includes('rebind'));
  const r4b = await curl(['-x', x, `http://app.localhost:${D}/dev`]);
  check('④ 리바인딩·*.localhost', lv.address === '127.0.0.1' && r4.code === '403' && conns === c0 + 1 && l4 !== '' && r4b.code === '200', `lvh.me → ${lv.address}, curl ${r4.code} "${r4.body.trim()}", 목적지 연결 +${conns - c0 - 1}(app.localhost 1개 뺌), 창 "${l4}", app.localhost ${r4b.code} "${r4b.body}"`);
  // ⑤
  const o1 = await raw(P, Buffer.from(`GET http://127.0.0.1:${D}/latin1 HTTP/1.1\r\nHost: 127.0.0.1:${D}\r\nX-Name: caf\xE9\r\n\r\n`, 'latin1'));
  const o2 = await raw(P, Buffer.from(`POST http://127.0.0.1:${D}/huge HTTP/1.1\r\nHost: 127.0.0.1:${D}\r\nContent-Length: 99999999999999999999\r\n\r\n`, 'latin1'));
  const r5 = await curl(['-x', x, `http://127.0.0.1:${D}/after-odd`]);
  check('⑤ 이상한 입력 뒤', r5.code === '200' && (await app.state()).includes('켜짐'), `latin1 → "${o1.split('\r\n')[0]}", 큰 CL → "${o2.split('\r\n')[0]}", 뒤 curl ${r5.code}`);
  // ⑥
  await app.click('button[data-action="pause"]');
  await waitFor(async () => (await app.state()).includes('기록 멈춤'), 2000, '멈춤').catch(() => {});
  const n6 = (await app.rows()).length;
  const r6 = await curl(['-x', x, `http://127.0.0.1:${D}/paused`]);
  await sleep(1000);
  const n6b = (await app.rows()).length;
  const st6 = await app.state();
  await app.click('button[data-action="pause"]');
  await waitFor(async () => !(await app.state()).includes('기록 멈춤'), 2000, '재개').catch(() => {});
  const r6b = await curl(['-x', x, `http://127.0.0.1:${D}/resumed`]);
  const l6 = await row(app, (t) => t.includes('/resumed'));
  check('⑥ 기록 멈춤', r6.code === '200' && n6b === n6 && st6.includes('기록 멈춤') && r6b.code === '200' && l6 !== '', `멈춤 상태 "${st6}", curl ${r6.code}, 줄 ${n6} → ${n6b}, 재개 뒤 "${l6}"`);
} finally {
  await app.close();
}
// ⑦
const Q = await freePort();
const [q6, holder] = await listenV6(Q);
const app2 = await launchApp(exe, String(Q));
try {
  let st = '';
  await waitFor(async () => { st = (await app2.state()) ?? ''; return st.includes('꺼짐'); }, 10000, '꺼짐').catch(() => {});
  const c7 = await connectResult('127.0.0.1', Q);
  const r7 = await curl(['-x', `http://127.0.0.1:${Q}`, `http://127.0.0.1:${D}/refused`]);
  check('⑦ 시작 거절', q6 === 'listening' && st.includes('꺼짐') && c7 !== 'connected' && r7.code === '000', `남이 [::1]:${Q} 먼저 → 상태 "${st}", 127.0.0.1:${Q} 연결 ${c7}, curl ${r7.code}`);
} finally {
  holder?.close();
  srv.closeAllConnections?.();
  srv.close();
  await app2.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
