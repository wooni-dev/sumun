// [SEC-5 검토] 남이 SO_EXCLUSIVEADDRUSE로 [::]:P(IPv6 전용, DualMode 끔) 또는 0.0.0.0:P를 먼저 열면 sumun 쪽 오류 코드는 무엇이고
// ::1·localhost 접속은 누가 받나. EACCES를 "IPv6 없음"처럼 넘기면 어떻게 되는지 보기 위한 것. 같은 사용자 계정.
// 실행: node scripts/probe/sec5-review/v4-exclusive-v6only.mjs
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
const PS1 = path.join(import.meta.dirname, 'v2-sockopt.ps1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dotnet = (port, mode, addr, dual) => {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1, '-Port', String(port), '-Mode', mode, '-Addr', addr, '-Seconds', '6'];
  if (dual) args.push('-DualMode');
  const c = spawn('powershell.exe', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((r) => c.stdout.once('data', (d) => r({ result: String(d).trim(), kill: () => c.kill() })));
};
const mine = (host, port) => new Promise((r) => { const s = net.createServer((c) => c.end('REAL')); s.once('error', (e) => r({ code: e.code })); s.listen(port, host, () => r({ code: 'OK', s })); });
const who = (host, port) => new Promise((r) => { const s = net.connect({ host, port, autoSelectFamily: true }); let b = ''; s.on('data', (d) => (b += d)); s.on('close', () => r(`${b || 'closed'}@${s.remoteAddress ?? '?'}`)); s.on('error', (e) => r(e.code)); s.setTimeout(1500, () => (s.destroy(), r('TIMEOUT'))); });
const free = async () => { const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; };
for (const [mode, addr, dual] of [['exclusive', '::', false], ['exclusive', '0.0.0.0', false], ['reuse', '::', false]]) {
  const P = await free();
  const o = await dotnet(P, mode, addr, dual);
  await sleep(200);
  const a = await mine('127.0.0.1', P);
  const b = await mine('::1', P);
  const r = { other: `${mode} ${addr}${dual ? ' dual' : ' v6only/v4'}`, result: o.result, my127: a.code, my6: b.code };
  for (const t of ['127.0.0.1', '::1', 'localhost']) r[t] = await who(t, P);
  console.log(JSON.stringify(r));
  o.kill(); a.s?.close(); b.s?.close();
  await sleep(200);
}
