// [SEC-4] 실측 E212 ①②: 실제 진입점(node src/index.ts)과 실제 curl로 리바인딩 차단을 본다.
//   이 PC의 컴퓨터 이름은 사설·링크 로컬 주소로 풀린다(sec4-review r3) — 공개 이름처럼 보이는 이름이 내부 주소로 풀리는 실제 사례.
//   ① 기본 실행: 같은 요청 두 번 → 403 두 번, 본문에 이름·주소 없음, 터미널 안내 줄 1번 ② --allow-local-names → 403이 아님
// 실행: node scripts/probe/sec4-real.mjs   출력: 단계별 JSON 한 줄씩(컴퓨터 이름은 <PC>로 가림)
import { spawn, execFile } from 'node:child_process';
import dns from 'node:dns';
import net from 'node:net';
import os from 'node:os';

const log = (k, v) => console.log(JSON.stringify({ [k]: v }));
const me = os.hostname();
const hide = (s) => String(s).split(me).join('<PC>');
const freePort = async () => {
  for (;;) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    if (await new Promise((r) => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))); })) return p;
  }
};
const curl = (proxyPort, url) =>
  new Promise((resolve) => execFile('curl.exe', ['-s', '-m', '10', '-x', `http://127.0.0.1:${proxyPort}`, '-w', '\n%{http_code}', url], (_e, out) => {
    const i = out.lastIndexOf('\n');
    resolve({ status: Number(out.slice(i + 1)), body: out.slice(0, i) });
  }));

const addrs = (await dns.promises.lookup(me, { all: true })).map((a) => a.address);
log('pc-name-resolves-to', addrs.map((a) => (a.includes(':') ? a.replace(/:[0-9a-f:%]+$/i, ':…') : a.replace(/\.\d+\.\d+$/, '.x.x'))));

async function run(extra) {
  const P = await freePort();
  const closed = await freePort();
  const child = spawn(process.execPath, ['src/index.ts', '--port', String(P), '--no-dashboard', ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (c) => (out += c));
  child.stderr.setEncoding('utf8').on('data', (c) => (out += c));
  const end = Date.now() + 10000;
  while (!out.includes('프록시를 시작했습니다') && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  const r1 = await curl(P, `http://${me}:${closed}/a`);
  const r2 = await curl(P, `http://${me}:${closed}/b`);
  await new Promise((r) => setTimeout(r, 300));
  child.kill();
  const leaks = [me.toLowerCase(), ...addrs.map((a) => a.toLowerCase())].filter((x) => r1.body.toLowerCase().includes(x));
  return {
    args: extra,
    statuses: [r1.status, r2.status],
    body: r1.body.slice(0, 160),
    bodyLeaks: leaks.length,
    guideLines: out.split('\n').filter((l) => l.includes('--allow-local-names')).length,
    output: hide(out).split('\n').filter(Boolean).map((l) => l.slice(0, 140)),
  };
}

log('default', await run([]));
log('allow-local-names', await run(['--allow-local-names']));
