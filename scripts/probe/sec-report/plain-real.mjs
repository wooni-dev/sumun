// [SEC 보고서] 실측(O52): SEC-T 흐름 중 평문 경로를 실제 진입점과 실제 curl로 — 평문 POST(127.0.0.1 목적지), localhost 개발 서버, 닫힌 포트 502,
// 그리고 대시보드 API(토큰)에 세 기록이 보이는지. HTTPS 복호화·::1·리바인딩·켤 때 안내는 sec8-real·sec5-real·sec4-real·sec7-real이 본다.
// 실행: node scripts/probe/sec-report/plain-real.mjs   (저장소 루트에서) 토큰·쿠키 값은 출력하지 않는다.
import { spawn, execFile } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = true;
const check = (cond, label) => {
  console.log(`${cond ? 'OK ' : 'NG '} ${label}`);
  if (!cond) ok = false;
};
const listen = (server, host = '127.0.0.1') => new Promise((r) => server.listen(0, host, () => r(server.address().port)));
const freePort = async () => {
  const s = net.createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
};
const curl = (proxy, args) =>
  new Promise((r) => execFile('curl.exe', ['-s', '-m', '10', '-x', `http://127.0.0.1:${proxy}`, '-w', '\n%{http_code}', ...args], (_e, out) => {
    const i = out.lastIndexOf('\n');
    r({ body: out.slice(0, i), status: Number(out.slice(i + 1)) });
  }));

// 목적지: 받은 본문을 돌려주는 평문 서버(127.0.0.1) — localhost 개발 서버 역할도 같은 서버
const hits = [];
const up = http.createServer((q, res) => {
  hits.push(`${q.method} ${q.url}`);
  const c = [];
  q.on('data', (d) => c.push(d));
  q.on('end', () => res.writeHead(200, { 'content-type': 'text/plain' }).end(Buffer.concat(c)));
});
const U = await listen(up);
const closed = await freePort();
const port = await freePort();
const child = spawn(process.execPath, ['src/index.ts', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
child.stdout.on('data', (d) => (out += d));
for (let i = 0; i < 100 && !/#t=/.test(out); i++) await sleep(100);
const dashUrl = out.match(/http:\/\/127\.0\.0\.1:\d+\/#t=[A-Za-z0-9_-]+/)?.[0];
check(!!dashUrl, '시작 줄과 대시보드 주소');
try {
  const a = await curl(port, ['-H', 'Cookie: k=PLAIN-COOKIE', '--data-binary', 'hello-sumun', `http://127.0.0.1:${U}/submit?x=1`]);
  console.log('평문 POST 127.0.0.1 →', a.status, JSON.stringify(a.body));
  check(a.status === 200 && a.body === 'hello-sumun', '평문 POST 200, 본문 그대로');
  const b = await curl(port, [`http://127.0.0.1:${closed}/`]);
  console.log('닫힌 포트 →', b.status, JSON.stringify(b.body.slice(0, 80)));
  check(b.status === 502, '닫힌 포트 502');
  const c = await curl(port, ['--data-binary', 'dev-body', `http://localhost:${U}/dev`]);
  console.log('localhost 개발 서버 →', c.status, JSON.stringify(c.body));
  check(c.status === 200 && hits.includes('POST /dev'), 'localhost 개발 서버 200, 목적지에 닿음(리바인딩 차단이 막지 않음)');
  await sleep(500);
  const [base, token] = dashUrl.split('/#t=');
  const list = await (await fetch(`${base}/api/flows`, { headers: { authorization: `Bearer ${token}` } })).json();
  const rows = list.items.map((s) => `${s.method} ${s.url} ${s.status ?? s.error?.code ?? s.state}`);
  console.log('대시보드 목록:', rows);
  check(rows.some((r) => r.includes('/submit?x=1') && r.includes('200')), '목록에 평문 POST');
  check(rows.some((r) => r.includes(`127.0.0.1:${closed}`)), '목록에 닫힌 포트 기록');
  check(rows.some((r) => r.includes(`localhost:${U}/dev`)), '목록에 localhost 개발 서버');
  const noTok = await fetch(`${base}/api/flows`);
  check(noTok.status === 401 || noTok.status === 403, `토큰 없으면 거절(${noTok.status})`);
  const lines = out.split('\n').filter(Boolean);
  console.log('터미널 요약 줄:', lines.slice(1).map((l) => l.replace(/#t=\S+/, '#t=<토큰>')));
  check(!out.includes('PLAIN-COOKIE') && !out.includes('hello-sumun'), '터미널에 쿠키·본문 없음');
} finally {
  child.kill();
  up.close();
}
console.log(ok ? '결과: 모두 OK' : '결과: NG 있음');
process.exit(ok ? 0 : 1);
