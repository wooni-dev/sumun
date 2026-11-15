// [CORE-5] E491(O31)·E492 실제 클라이언트 실측. 이번 빌드 앱을 WebDriver로 켜고 실제 curl.exe로
//  ① 창의 기록 멈춤 버튼을 누르면 1초 안에 상태 "켜짐 … · 기록 멈춤", 버튼 글자가 바뀜
//  ② 멈춘 동안 curl 200·목적지가 받음·1초 뒤 줄 수 그대로
//  ③ 멈춘 동안 127.0.0.1:P·[::1]:P 연결됨, 남의 [::1]:P 열기 EADDRINUSE
//  ④ 다시 누르면 꼬리 글자가 사라지고 새 curl 줄이 2초 안에
//  ⑤ SSE 목적지(머리 뒤 열린 채)에 curl → 열린 동안 1초 안에 200 줄
//  ⑥ [탐색] 클릭부터 상태 글자에 "기록 멈춤"이 보일 때까지 걸린 시간
// 실행: node scripts/probe/core5-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor, connectResult, sleep } from '../../test/core/_app.mjs';

const BTN = 'button[data-action="pause"]';
const exe = build();
const seen = [];
let sseRes = null;
const srv = http.createServer((req, res) => {
  seen.push(req.url);
  if (req.url === '/sse') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: 1\n\n');
    sseRes = res;
    return;
  }
  req.resume();
  req.on('end', () => res.end('dest-ok'));
});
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

const results = [];
const check = (name, okv, detail) => { results.push(okv); console.log(`${okv ? 'OK ' : 'NG '} ${name} — ${detail}`); };
const P = await freePort();
const app = await launchApp(exe, String(P));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const x = `http://127.0.0.1:${P}`;
  const label0 = await app.script(`return document.querySelector('${BTN}').textContent;`);
  await curl(['-x', x, `http://127.0.0.1:${D}/before`]);
  await waitFor(async () => (await app.rows()).some((t) => t.includes('/before')), 5000, '/before 줄');

  // ① ⑥
  const t0 = Date.now();
  await app.click(BTN);
  let state = '';
  const shown = await waitFor(async () => { state = await app.state(); return state.includes('기록 멈춤'); }, 3000, '기록 멈춤').then(() => Date.now() - t0);
  const label1 = await app.script(`return document.querySelector('${BTN}').textContent;`);
  check('① 멈춤 표시', shown <= 1000 && state.includes('켜짐') && label1 !== label0, `상태 "${state}", 버튼 "${label0}" → "${label1}", ${shown}ms`);
  console.log(`⑥ [탐색] 클릭 → 기록 멈춤 표시: ${shown}ms`);

  // ②
  const n1 = (await app.rows()).length;
  const r2 = await curl(['-x', x, `http://127.0.0.1:${D}/during`]);
  await sleep(1000);
  const n2 = (await app.rows()).length;
  check('② 멈춘 동안 중계·줄 그대로', r2.code === '200' && seen.includes('/during') && n2 === n1, `curl ${r2.code} ${r2.body}, 목적지 /during ${seen.includes('/during')}, 줄 ${n1} → ${n2}`);

  // ③
  const c4 = await connectResult('127.0.0.1', P);
  const c6 = await connectResult('::1', P);
  const other = await new Promise((res) => { const s = net.createServer(); s.once('error', (e) => res(e.code)); s.listen({ host: '::1', port: P, exclusive: true }, () => s.close(() => res('listening'))); });
  check('③ 포트 그대로', c4 === 'connected' && c6 === 'connected' && other === 'EADDRINUSE', `127.0.0.1 ${c4}, ::1 ${c6}, 남의 [::1]:P ${other}`);

  // ④
  await app.click(BTN);
  await waitFor(async () => !(await app.state()).includes('기록 멈춤'), 3000, '꼬리 글자 사라짐');
  const s4 = await app.state();
  const r4 = await curl(['-x', x, `http://127.0.0.1:${D}/resumed`]);
  const t4 = Date.now();
  await waitFor(async () => (await app.rows()).some((t) => t.includes('/resumed')), 5000, '/resumed 줄');
  const rows4 = await app.rows();
  check('④ 재개', !s4.includes('기록 멈춤') && r4.code === '200' && Date.now() - t4 <= 2000 && !rows4.some((t) => t.includes('/during')), `상태 "${s4}", curl ${r4.code}, 줄 ${Date.now() - t4}ms 안, /during 줄 없음 ${!rows4.some((t) => t.includes('/during'))}`);

  // ⑤
  const sse = spawn('curl.exe', ['-s', '-N', '-m', '20', '-x', x, `http://127.0.0.1:${D}/sse`]);
  let got = '';
  sse.stdout.on('data', (d) => { got += d; });
  await waitFor(async () => got.includes('data: 1'), 5000, 'curl이 SSE 첫 데이터를 받음');
  const t5 = Date.now();
  let row5 = '';
  await waitFor(async () => { row5 = (await app.rows()).find((t) => t.includes('/sse')) ?? ''; return row5.includes(' 200'); }, 3000, 'SSE 200 줄').catch(() => {});
  check('⑤ SSE 열린 동안 200 줄', row5.includes(' 200') && Date.now() - t5 <= 1000 && sse.exitCode === null, `줄 "${row5}", ${Date.now() - t5}ms, curl 아직 열림 ${sse.exitCode === null}`);
  sseRes?.end();
  sse.kill();
} finally {
  await app.close();
  srv.closeAllConnections?.();
  srv.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
