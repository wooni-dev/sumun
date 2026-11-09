// [SEC-5 검토] 이상한 표기로 같은 포트를 열 수 있나: ::ffff:127.0.0.1, ::1%1(범위 ID), 0:0:0:0:0:0:0:1, 127.0.0.2.
// sumun처럼 127.0.0.1+::1을 먼저 연 뒤 다른 프로세스가 시도, 그리고 반대로 먼저 열어 둔 뒤 sumun이 시도. 같은 사용자 계정.
// 실행: node scripts/probe/sec5-review/v5-odd-binds.mjs
import net from 'node:net';
import { spawn } from 'node:child_process';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const other = (host, port) => { const c = spawn(process.execPath, ['-e', `const s=require('node:net').createServer(c=>c.end('FAKE'));s.once('error',e=>{console.log('ERR '+e.code);setTimeout(()=>process.exit(0),50)});s.listen(${port},${JSON.stringify(host)},()=>console.log('LISTENING'))`], { stdio: ['ignore', 'pipe', 'inherit'] }); return new Promise((r) => c.stdout.once('data', (d) => r({ result: String(d).trim(), kill: () => c.kill() }))); };
const mine = (host, port) => new Promise((r) => { const s = net.createServer((c) => c.end('REAL')); s.once('error', (e) => r({ code: e.code })); s.listen(port, host, () => r({ code: 'OK', s })); });
const who = (host, port) => new Promise((r) => { const s = net.connect({ host, port, autoSelectFamily: true }); let b = ''; s.on('data', (d) => (b += d)); s.on('close', () => r(b || 'closed')); s.on('error', (e) => r(e.code)); s.setTimeout(1500, () => (s.destroy(), r('TIMEOUT'))); });
const free = async () => { const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; };
for (const h of ['::ffff:127.0.0.1', '::1%1', '0:0:0:0:0:0:0:1', '127.0.0.2']) {
  let P = await free();
  const a = await mine('127.0.0.1', P), b = await mine('::1', P);
  const o = await other(h, P);
  const r1 = { after: h, result: o.result, '127.0.0.1': await who('127.0.0.1', P), '::1': await who('::1', P), localhost: await who('localhost', P) };
  console.log('sumun 먼저', JSON.stringify(r1));
  o.kill(); a.s?.close(); b.s?.close(); await sleep(150);
  P = await free();
  const o2 = await other(h, P);
  const a2 = await mine('127.0.0.1', P), b2 = await mine('::1', P);
  const r2 = { before: h, result: o2.result, my: `${a2.code}/${b2.code}`, '127.0.0.1': await who('127.0.0.1', P), '::1': await who('::1', P), localhost: await who('localhost', P) };
  console.log('남 먼저 ', JSON.stringify(r2));
  o2.kill(); a2.s?.close(); b2.s?.close(); await sleep(150);
}
