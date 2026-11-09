// [SEC-5 검토] 바인딩 조합 실험. 127.0.0.1·::1만 쓴다. 외부 네트워크 없음.
// A) "남"(다른 프로세스)이 먼저 X:P를 열면, sumun처럼 127.0.0.1:P와 ::1:P를 차례로 열 수 있나
// B) sumun처럼 둘 다 먼저 연 뒤 남이 X:P를 열 수 있나, 그 뒤 127.0.0.1·::1·localhost·0.0.0.0·[::] 접속은 누가 받나
// 실행: node scripts/probe/sec5-review/v1-bind-matrix.mjs
import net from 'node:net';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 다른 프로세스에서 listen. ipv6Only는 '::'일 때만 의미
function other(host, port, ipv6Only = false) {
  const code = `
    const net = require('node:net');
    const s = net.createServer((c) => c.end('FAKE'));
    s.once('error', (e) => { console.log('ERR ' + e.code); setTimeout(() => process.exit(0), 50); });
    s.listen({ port: ${port}, host: ${JSON.stringify(host)}, ipv6Only: ${ipv6Only} }, () => console.log('LISTENING'));
  `;
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve) => child.stdout.once('data', (d) => resolve({ result: String(d).trim(), kill: () => child.kill() })));
}

function mine(host, port) {
  return new Promise((resolve) => {
    const s = net.createServer((c) => c.end('REAL'));
    s.once('error', (e) => resolve({ code: e.code }));
    s.listen(port, host, () => resolve({ code: 'OK', s, port: s.address().port }));
  });
}

function who(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, autoSelectFamily: true });
    let b = '';
    s.on('data', (d) => (b += d));
    s.on('end', () => resolve(`${b}@${s.remoteAddress ?? '?'}`));
    s.on('error', (e) => resolve(e.code));
    s.setTimeout(1500, () => (s.destroy(), resolve('TIMEOUT')));
  });
}

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}

const others = [
  ['127.0.0.1', false],
  ['::1', false],
  ['0.0.0.0', false],
  ['::', false], // 듀얼 스택(Node 기본)
  ['::', true], // IPv6 전용
];

console.log('== A: 남이 먼저, sumun이 뒤(127.0.0.1 → ::1 순서) ==');
for (const [h, v6o] of others) {
  const P = await freePort();
  const o = await other(h, P, v6o);
  const a = await mine('127.0.0.1', P);
  const b = await mine('::1', P);
  const r = { other: `${h}${v6o ? '(v6only)' : ''}`, otherResult: o.result, my127: a.code, my6: b.code };
  if (a.s && b.s) Object.assign(r, { '127': await who('127.0.0.1', P), '::1': await who('::1', P), localhost: await who('localhost', P) });
  console.log(JSON.stringify(r));
  a.s?.close();
  b.s?.close();
  o.kill();
  await sleep(100);
}

console.log('== B: sumun이 먼저(127.0.0.1 + ::1), 남이 뒤 ==');
for (const [h, v6o] of others) {
  const P = await freePort();
  const a = await mine('127.0.0.1', P);
  const b = await mine('::1', P);
  const o = await other(h, P, v6o);
  const r = { other: `${h}${v6o ? '(v6only)' : ''}`, my127: a.code, my6: b.code, otherResult: o.result };
  for (const t of ['127.0.0.1', '::1', 'localhost', '0.0.0.0', '::', '::ffff:127.0.0.1']) r[t] = await who(t, P);
  console.log(JSON.stringify(r));
  a.s?.close();
  b.s?.close();
  o.kill();
  await sleep(100);
}

console.log('== C: sumun이 127.0.0.1만(지금 상태) — [::]·0.0.0.0 접속은 어디로 ==');
{
  const P = await freePort();
  const a = await mine('127.0.0.1', P);
  const r = {};
  for (const t of ['127.0.0.1', '::1', 'localhost', '0.0.0.0', '::', '::ffff:127.0.0.1']) r[t] = await who(t, P);
  console.log(JSON.stringify(r));
  a.s.close();
}

console.log('== D: sumun이 둘 다 — [::] 접속, ::ffff 접속 ==');
{
  const P = await freePort();
  const a = await mine('127.0.0.1', P);
  const b = await mine('::1', P);
  const r = {};
  for (const t of ['::', '0:0:0:0:0:0:0:0', '::ffff:0.0.0.0', '0.0.0.0']) r[t] = await who(t, P);
  console.log(JSON.stringify(r));
  a.s.close();
  b.s.close();
}
