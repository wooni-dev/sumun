// [SEC-5] 실측 E216 ①②: 실제 진입점(node src/index.ts)으로 두 주소 바인딩과 ::1 선점 거절을 본다.
//   ① 시작 뒤 netstat -ano: 프록시·대시보드 포트가 127.0.0.1과 [::1]에 LISTENING, PID 같음 ② 이 프로세스가 먼저 [::1]:Q를 잡으면 시작 실패 문구에 [::1]:Q, 127.0.0.1:Q는 남지 않음
// 실행: node scripts/probe/sec5-real.mjs   출력: 단계별 JSON 한 줄씩
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';

const log = (k, v) => console.log(JSON.stringify({ [k]: v }));
const squat = (p, h) => new Promise((r) => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, h, () => s.close(() => r(true))); });
const freePort = async () => {
  for (;;) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    if ((await squat(p, '127.0.0.1')) && (await squat(p, '::1')) && (await squat(p + 1, '127.0.0.1')) && (await squat(p + 1, '::1'))) return p;
  }
};
const connects = (h, p) => new Promise((r) => { const s = net.connect(p, h, () => (s.destroy(), r(true))); s.on('error', () => r(false)); s.setTimeout(1000, () => (s.destroy(), r(false))); });
const listening = (port) =>
  execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }).split('\n').concat(execFileSync('netstat', ['-ano', '-p', 'TCPv6'], { encoding: 'utf8' }).split('\n'))
    .map((l) => l.trim().split(/\s+/)).filter((c) => c[3] === 'LISTENING' && c[1]?.endsWith(`:${port}`)).map((c) => `${c[1]} pid=${c[4]}`);

function run(port) {
  const child = spawn(process.execPath, ['src/index.ts', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (c) => (out += c));
  child.stderr.setEncoding('utf8').on('data', (c) => (out += c));
  return { child, out: () => out, exited: new Promise((r) => child.on('exit', (c) => r(c))) };
}

const P = await freePort();
const a = run(P);
const end = Date.now() + 10000;
while (!a.out().includes('프록시를 시작했습니다') && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
const D = Number(a.out().match(/127\.0\.0\.1:(\d+)\/#t=/)?.[1]);
log('1-listening', { proxy: listening(P), dashboard: listening(D), childPid: a.child.pid, ipv6Warning: a.out().includes('IPv6 루프백') });
a.child.kill();
await a.exited;

const Q = await freePort();
const h = net.createServer((c) => c.destroy());
await new Promise((r) => h.listen(Q, '::1', r));
const b = run(Q);
const code = await Promise.race([b.exited, new Promise((r) => setTimeout(() => r('timeout'), 8000))]);
log('2-squatted', { exitCode: code, message: b.out().trim(), v4Left: await connects('127.0.0.1', Q) });
b.child.kill();
h.close();
