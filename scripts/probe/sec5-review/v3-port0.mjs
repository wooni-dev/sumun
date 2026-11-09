// [SEC-5 검토] port 0(임시 포트): 127.0.0.1:0으로 받은 번호 P를 ::1:P에도 열 수 있나.
// (1) 아무도 없을 때 N번  (2) 다른 프로세스가 ::1에 임시 포트 리스너를 많이 열어 둔 뒤(=다른 프로그램·병렬 테스트)
// (3) 반대 순서 ::1:0 → 127.0.0.1:P  (4) 나가는 연결이 많을 때(로컬 포트로 쓰이는 번호)
// 실행: node scripts/probe/sec5-review/v3-port0.mjs
import net from 'node:net';
import { spawn } from 'node:child_process';

const listen = (port, host) =>
  new Promise((resolve) => {
    const s = net.createServer((c) => c.destroy());
    s.once('error', (e) => resolve({ code: e.code }));
    s.listen(port, host, () => resolve({ code: 'OK', s, port: s.address().port }));
  });
const close = (s) => new Promise((r) => (s ? s.close(() => r()) : r()));

async function pairs(n, first, second) {
  const tally = {};
  const held = [];
  for (let i = 0; i < n; i++) {
    const a = await listen(0, first);
    const b = await listen(a.port, second);
    tally[b.code] = (tally[b.code] ?? 0) + 1;
    held.push(a.s, b.s);
  }
  await Promise.all(held.map(close));
  return tally;
}

console.log('(1) 127.0.0.1:0 → ::1:P, 200번(열어 둔 채):', JSON.stringify(await pairs(200, '127.0.0.1', '::1')));
console.log('(3) ::1:0 → 127.0.0.1:P, 200번:', JSON.stringify(await pairs(200, '::1', '127.0.0.1')));

// (2) 다른 프로세스가 ::1:0 리스너 300개를 열어 둔다
const child = spawn(process.execPath, ['-e', `
  const net = require('node:net'); const ports = []; let n = 0;
  for (let i = 0; i < 300; i++) { const s = net.createServer(); s.listen(0, '::1', () => { ports.push(s.address().port); if (++n === 300) console.log(JSON.stringify(ports)); }); }
  setTimeout(() => process.exit(0), 60000);
`], { stdio: ['ignore', 'pipe', 'inherit'] });
let buf = '';
const v6ports = await new Promise((r) => child.stdout.on('data', (d) => ((buf += d), buf.includes(']') && r(JSON.parse(buf)))));
const v6set = new Set(v6ports);
{
  const tally = {};
  let collide = 0;
  const held = [];
  for (let i = 0; i < 300; i++) {
    const a = await listen(0, '127.0.0.1');
    if (v6set.has(a.port)) collide++;
    const b = await listen(a.port, '::1');
    tally[b.code] = (tally[b.code] ?? 0) + 1;
    held.push(a.s, b.s);
  }
  console.log('(2) 다른 프로세스가 ::1 리스너 300개(범위', Math.min(...v6ports), '~', Math.max(...v6ports), ') 연 뒤 127.0.0.1:0 → ::1:P 300번:', JSON.stringify(tally), '받은 번호가 남의 ::1 번호와 같음:', collide);
  await Promise.all(held.map(close));
}
child.kill();

// (4) 나가는 연결 200개를 열어 둔 채(로컬 포트 점유) 127.0.0.1:0 → ::1:P
{
  const srv = await listen(0, '::1');
  const conns = await Promise.all(Array.from({ length: 200 }, () => new Promise((r) => { const c = net.connect(srv.port, '::1', () => r(c)); c.on('error', () => r(c)); })));
  const local = new Set(conns.map((c) => c.localPort));
  const tally = {};
  let collide = 0;
  const held = [];
  for (let i = 0; i < 100; i++) {
    const a = await listen(0, '127.0.0.1');
    if (local.has(a.port)) collide++;
    const b = await listen(a.port, '::1');
    tally[b.code] = (tally[b.code] ?? 0) + 1;
    held.push(a.s, b.s);
  }
  console.log('(4) ::1 나가는 연결 200개 열린 채 127.0.0.1:0 → ::1:P 100번:', JSON.stringify(tally), '받은 번호가 ::1 나가는 로컬 포트와 같음:', collide);
  conns.forEach((c) => c.destroy());
  await Promise.all([...held, srv.s].map(close));
}
