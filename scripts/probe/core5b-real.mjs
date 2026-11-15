// [CORE-5b] E495(O31)·E496 실제 클라이언트 실측. 이번 빌드 앱을 WebDriver로 켜고
//  ① 실제 curl 평문 200 요청 100개 + 원시 소켓 해석 불가 요청(400) 600개 = 700줄 → 창이 700줄을 모두 그림
//  ② 창 안에서 flows_since(0) 한 번 = 500건, flows_since(그 500건의 가장 큰 rev) = 200건
//  ③ [탐색] 10,000줄을 만든 뒤 flows_since(0) 한 번의 응답 바이트·걸린 시간
// 실행: node scripts/probe/core5b-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('dest-ok')); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const D = srv.address().port;

function curl(args) {
  return new Promise((res) => {
    const c = spawn('curl.exe', ['-s', '-m', '15', '-o', '-', '-w', '\n%{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => { const i = out.lastIndexOf('\n'); res(out.slice(i + 1).trim()); });
  });
}
function garbage(port) {
  return new Promise((res) => {
    const k = net.connect({ host: '127.0.0.1', port });
    let out = '';
    k.on('data', (d) => { out += d.toString('latin1'); });
    k.on('error', () => res(''));
    k.on('close', () => res(out.split(' ')[1] ?? ''));
    k.on('connect', () => k.write('NOT-HTTP\r\n\r\n'));
  });
}
async function batch(n, size, fn) {
  const out = [];
  for (let i = 0; i < n; i += size) out.push(...(await Promise.all(Array.from({ length: Math.min(size, n - i) }, (_, j) => fn(i + j)))));
  return out;
}

const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const P = await freePort();
const app = await launchApp(exe, String(P));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const c200 = await batch(100, 20, (i) => curl(['-x', `http://127.0.0.1:${P}`, `http://127.0.0.1:${D}/r${i}`]));
  const c400 = await batch(600, 50, () => garbage(P));
  await waitFor(async () => (await app.rows()).length >= 700, 30000, '창 700줄');
  const rows = await app.rows();
  check('① 창 700줄', rows.length === 700 && c200.every((c) => c === '200') && c400.every((c) => c === '400'), `curl 200 ${c200.filter((c) => c === '200').length}개, 400 ${c400.filter((c) => c === '400').length}개, 창 ${rows.length}줄(그중 /r 줄 ${new Set(rows.filter((t) => t.includes('/r'))).size}개 서로 다름)`);
  const page = (after) => app.asyncScript(`
    const done = arguments[arguments.length - 1];
    const t = performance.now();
    window.__TAURI_INTERNALS__.invoke('flows_since', { after: ${after} }).then((a) => done([a.length, a.reduce((m, f) => Math.max(m, f.rev), 0), JSON.stringify(a).length, Math.round(performance.now() - t)]), (e) => done([String(e)]));
  `);
  const [n1, last] = await page(0);
  const [n2] = await page(last);
  check('② 이어 받기', n1 === 500 && n2 === 200, `flows_since(0) ${n1}건, flows_since(${last}) ${n2}건`);

  await batch(9300, 50, () => garbage(P));
  const [n3, , bytes, ms] = await page(0);
  console.log(`③ [탐색] 기록 10,000줄에서 flows_since(0): ${n3}건, 응답 JSON ${bytes}바이트, ${ms}ms`);
} finally {
  await app.close();
  srv.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
