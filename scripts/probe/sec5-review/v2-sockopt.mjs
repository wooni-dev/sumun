// [SEC-5 검토] Node(=sumun 방식)로 127.0.0.1·::1을 연 뒤/전에, .NET 소켓이 SO_REUSEADDR·SO_EXCLUSIVEADDRUSE·DualMode로
// 같은 포트를 열 수 있는지, 그 뒤 접속은 누가 받는지. 같은 사용자 계정에서만 확인한다(다른 계정은 추측).
// 실행: node scripts/probe/sec5-review/v2-sockopt.mjs
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PS1 = path.join(import.meta.dirname, 'v2-sockopt.ps1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function dotnet(port, mode, addr, dual = false) {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1, '-Port', String(port), '-Mode', mode, '-Addr', addr, '-Seconds', '8'];
  if (dual) args.push('-DualMode');
  const child = spawn('powershell.exe', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve) => child.stdout.once('data', (d) => resolve({ result: String(d).trim(), kill: () => child.kill() })));
}
function mine(host, port) {
  return new Promise((resolve) => {
    const s = net.createServer((c) => c.end('REAL'));
    s.once('error', (e) => resolve({ code: e.code }));
    s.listen(port, host, () => resolve({ code: 'OK', s }));
  });
}
function who(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, autoSelectFamily: true });
    let b = '';
    s.on('data', (d) => (b += d));
    s.on('end', () => resolve(`${b}@${s.remoteAddress ?? '?'}`));
    s.on('close', () => resolve(`${b || 'closed'}@${s.remoteAddress ?? '?'}`));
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

const cases = [
  ['reuse', '::1', false],
  ['reuse', '::', false],
  ['reuse', '::', true],
  ['reuse', '127.0.0.1', false],
  ['exclusive', '::', true],
  ['exclusive', '::1', false],
  ['plain', '::', true],
];

console.log('== B: sumun(Node) 먼저 127.0.0.1+::1, 그 뒤 .NET ==');
for (const [mode, addr, dual] of cases) {
  const P = await freePort();
  const a = await mine('127.0.0.1', P);
  const b = await mine('::1', P);
  const o = await dotnet(P, mode, addr, dual);
  await sleep(200);
  const r = { dotnet: `${mode} ${addr}${dual ? ' dual' : ''}`, my: `${a.code}/${b.code}`, result: o.result };
  for (const t of ['127.0.0.1', '::1', 'localhost']) r[t] = await who(t, P);
  console.log(JSON.stringify(r));
  o.kill();
  a.s?.close();
  b.s?.close();
  await sleep(200);
}

console.log('== A: .NET 먼저, 그 뒤 sumun(Node) 127.0.0.1 → ::1 ==');
for (const [mode, addr, dual] of cases) {
  const P = await freePort();
  const o = await dotnet(P, mode, addr, dual);
  await sleep(200);
  const a = await mine('127.0.0.1', P);
  const b = await mine('::1', P);
  const r = { dotnet: `${mode} ${addr}${dual ? ' dual' : ''}`, result: o.result, my: `${a.code}/${b.code}` };
  for (const t of ['127.0.0.1', '::1', 'localhost']) r[t] = await who(t, P);
  console.log(JSON.stringify(r));
  o.kill();
  a.s?.close();
  b.s?.close();
  await sleep(200);
}
