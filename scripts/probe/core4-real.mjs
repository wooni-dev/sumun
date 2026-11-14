// [CORE-4] E482(O31)·E483 실제 클라이언트 실측.
//  이번 빌드 앱을 WebDriver로 켜고 실제 curl.exe로
//  ① 평문 http://lvh.me:D/ (공개 DNS가 127.0.0.1로 풂) → 403, 목적지 연결 0, 창 줄에 rebind와 (127.0.0.1)
//  ② curl -p(CONNECT) lvh.me:D → CONNECT 403, 목적지 연결 0
//  ③ 평문 http://app.localhost:D/ → 200, 창 줄에 → 127.0.0.1:D
//  ④ 127.0.0.1에만 열린 목적지를 http://localhost:D/ → 200, 1000ms 이하
//  ⑤ 원시 소켓 GET http://0x7f000001:D/ (curl은 이 표기를 바꿔 보내므로 원시로) → 400, 500ms 이하
//  ⑥ [탐색] 127.0.0.1에만·::1에만 열린 목적지를 localhost로 10번씩(최소·최대 ms)
// 실행: node scripts/probe/core4-real.mjs   (127.0.0.1·::1만 연다. 시스템 프록시·hosts는 바꾸지 않는다)
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { build, launchApp, freePort, waitFor } from '../../test/core/_app.mjs';

const exe = build();
function server(host, tag) {
  const s = { conns: 0, srv: null, port: 0 };
  s.srv = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(tag)); });
  s.srv.on('connection', () => { s.conns++; });
  return new Promise((r) => s.srv.listen(0, host, () => { s.port = s.srv.address().port; r(s); }));
}
const v4 = await server('127.0.0.1', 'dest-v4');
const v6 = await server('::1', 'dest-v6');
const D = v4.port;

function curl(args) {
  return new Promise((res) => {
    const t = Date.now();
    const c = spawn('curl.exe', ['-s', '-m', '15', '-o', '-', '-w', '\n%{http_connect} %{http_code}', ...args]);
    let out = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (exit) => {
      const i = out.lastIndexOf('\n');
      const [connect, code] = out.slice(i + 1).trim().split(' ');
      res({ exit, connect, code, body: out.slice(0, i), ms: Date.now() - t });
    });
  });
}
function raw(port, text) {
  return new Promise((res) => {
    const t = Date.now();
    const k = net.connect({ host: '127.0.0.1', port });
    let got = '';
    k.on('data', (d) => { got += d.toString('latin1'); });
    k.on('error', () => {});
    k.on('close', () => res({ line: got.split('\r\n')[0], ms: Date.now() - t }));
    k.on('connect', () => k.write(text));
  });
}

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'OK' : 'NG'} ${name}: ${detail}`); };
const P = await freePort();
const app = await launchApp(exe, String(P));
try {
  await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
  const x = ['-x', `http://127.0.0.1:${P}`];

  const c0 = v4.conns;
  const a = await curl([...x, `http://lvh.me:${D}/rebind`]);
  await waitFor(async () => (await app.rows()).some((t) => t.includes('lvh.me')), 5000, 'lvh.me 줄');
  const rowA = (await app.rows()).find((t) => t.includes('lvh.me'));
  check('① 평문 lvh.me', a.code === '403' && v4.conns === c0 && rowA.includes('rebind') && rowA.includes('(127.0.0.1)'), `HTTP ${a.code}, 목적지 연결 +${v4.conns - c0}, 창 줄 ${JSON.stringify(rowA)}, ${a.ms}ms`);

  const b = await curl(['-p', ...x, `http://lvh.me:${D}/rebind-tunnel`]);
  check('② CONNECT lvh.me', b.connect === '403' && b.exit !== 0 && v4.conns === c0, `curl exit ${b.exit}, CONNECT ${b.connect}, 목적지 연결 +${v4.conns - c0}, ${b.ms}ms`);

  const c = await curl([...x, `http://app.localhost:${D}/dev`]);
  await waitFor(async () => (await app.rows()).some((t) => t.includes('/dev')), 5000, '/dev 줄');
  const rowC = (await app.rows()).find((t) => t.includes('/dev'));
  check('③ 평문 app.localhost', c.code === '200' && c.body === 'dest-v4' && rowC.includes(`→ 127.0.0.1:${D}`), `HTTP ${c.code}, body ${JSON.stringify(c.body)}, 창 줄 ${JSON.stringify(rowC)}, ${c.ms}ms`);

  const d = await curl([...x, `http://localhost:${D}/v4-only`]);
  check('④ localhost → 127.0.0.1에만 열린 목적지', d.code === '200' && d.ms <= 1000, `HTTP ${d.code}, ${d.ms}ms`);

  const e = await raw(P, `GET http://0x7f000001:${D}/ HTTP/1.1\r\nHost: 0x7f000001:${D}\r\n\r\n`);
  check('⑤ 원시 0x7f000001', e.line.startsWith('HTTP/1.1 400') && e.ms <= 500, `${e.line}, ${e.ms}ms`);

  for (const [name, s] of [['127.0.0.1에만', v4], ['::1에만', v6]]) {
    const ms = [];
    for (let i = 0; i < 10; i++) ms.push((await curl([...x, `http://localhost:${s.port}/t${i}`])).ms);
    console.log(`⑥ [탐색] localhost → ${name} 열린 목적지 10번: 최소 ${Math.min(...ms)}ms, 최대 ${Math.max(...ms)}ms (${ms.join(',')})`);
  }
  console.log(`창 마지막 5줄: ${JSON.stringify((await app.rows()).slice(-5))}`);
} finally {
  await app.close();
  v4.srv.close();
  v6.srv.close();
}
console.log(results.every(Boolean) ? '결과: 모두 OK' : '결과: NG 있음');
process.exitCode = results.every(Boolean) ? 0 : 1;
