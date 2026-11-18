// [WID-2b 검토] 지금(WID-2b 전) sumun.exe를 같은 포트로 두 번 켰을 때, 포트를 다른 프로그램이 잡았을 때의 창·트레이·포트를 잰다.
// 창은 user32 읽기(test/wid/_win.mjs wins)와 WM_CLOSE만 쓴다. 실제 키·마우스 입력 없음. 웹뷰 폴더는 임시 폴더.
// 실행: node scripts/probe/wid2b-review/twice.mjs <sumun.exe 경로>
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { wins } from '../../../test/wid/_win.mjs';

const exe = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wv = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid2b-review-'));
const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: wv };
delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
const started = [];

const connect = (host, port) => new Promise((res) => {
  const k = net.connect({ host, port });
  const t = setTimeout(() => { k.destroy(); res('timeout'); }, 800);
  k.on('connect', () => { clearTimeout(t); k.destroy(); res('connected'); });
  k.on('error', (e) => { clearTimeout(t); res(e.code); });
});
async function freePort() {
  for (;;) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    const ok = await Promise.all(['127.0.0.1', '::1'].map((host) => new Promise((res) => {
      const s = net.createServer(); s.once('error', () => res(false)); s.listen({ host, port: p, exclusive: true }, () => s.close(() => res(true)));
    })));
    if (ok.every(Boolean)) return p;
  }
}
const hold = (host, port) => new Promise((res, rej) => { const s = net.createServer((k) => k.destroy()); s.once('error', rej); s.listen({ host, port, exclusive: true }, () => res(s)); });
const alive = (pid) => spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid));
const summary = (pid) => {
  const i = wins(pid);
  return { fg: i.fg, wins: i.wins.map((w) => `${w.cls}|${w.title}|${w.visible ? 'V' : 'h'}`) };
};
function launch(port) {
  const t0 = Date.now();
  const c = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  started.push(c.pid);
  c.t0 = t0;
  c.on('exit', (code) => { c.exitCode2 = code; c.exitAt = Date.now() - t0; });
  return c;
}
// 시작 뒤 ms 동안 창 목록을 여러 번 읽어 나온 클래스를 모은다
async function watch(c, ms) {
  const seen = new Map();
  const end = Date.now() + ms;
  while (Date.now() < end && c.exitCode2 === undefined) {
    for (const w of wins(c.pid).wins) if (!seen.has(w.cls + '|' + w.title)) seen.set(w.cls + '|' + w.title, Date.now() - c.t0);
    await sleep(100);
  }
  return Object.fromEntries(seen);
}
const kill = (pid) => spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' });

try {
  // A. 첫 번째
  const P = await freePort();
  const first = launch(P);
  let tBind = null;
  for (let i = 0; i < 300; i++) {
    if ((await connect('127.0.0.1', P)) === 'connected' && (await connect('::1', P)) === 'connected') { tBind = Date.now() - first.t0; break; }
    await sleep(50);
  }
  console.log('A first bind ms', tBind);
  await sleep(4000);
  console.log('A first windows', JSON.stringify(summary(first.pid)));

  // B. 같은 포트 두 번째
  const second = launch(P);
  const seen2 = await watch(second, 8000);
  console.log('B second classes(first seen ms)', JSON.stringify(seen2));
  console.log('B second alive after 8s', alive(second.pid), 'exit', second.exitCode2);
  console.log('B ports still connected', await connect('127.0.0.1', P), await connect('::1', P));
  kill(second.pid);

  // C. 다른 프로세스(이 스크립트)가 첫 번째 main에 WM_CLOSE — 지금도 바깥 프로그램이 창 상태를 바꿀 수 있는가
  const before = summary(first.pid);
  wins(first.pid, 'sumun');
  await sleep(1000);
  const after = summary(first.pid);
  console.log('C main before', before.wins.filter((w) => w.endsWith('|sumun|V') || w.endsWith('|sumun|h')), 'after', after.wins.filter((w) => w.includes('|sumun|')), 'alive', alive(first.pid), await connect('127.0.0.1', P));
  kill(first.pid);
  await sleep(1500);
  console.log('A after kill ports', await connect('127.0.0.1', P), await connect('::1', P));

  // D. 포트를 sumun이 아닌 프로그램(node)이 두 주소 모두 잡음
  const Q = await freePort();
  const h4 = await hold('127.0.0.1', Q); const h6 = await hold('::1', Q);
  const third = launch(Q);
  const seen3 = await watch(third, 6000);
  console.log('D other-program port: classes', JSON.stringify(seen3), 'alive', alive(third.pid));
  kill(third.pid); h4.close(); h6.close();

  // E. 127.0.0.1만 다른 프로그램 — sumun이 ::1을 잡았다 놓는가
  const R = await freePort();
  const only4 = await hold('127.0.0.1', R);
  const fourth = launch(R);
  await watch(fourth, 5000);
  console.log('E only 127.0.0.1 held: ::1 now', await connect('::1', R), 'alive', alive(fourth.pid));
  kill(fourth.pid); only4.close();
} finally {
  for (const pid of started) if (alive(pid)) kill(pid);
  await sleep(1500);
  try { rmSync(wv, { recursive: true, force: true }); } catch (e) { console.log('rm fail', e.code); }
  console.log('cleanup: sumun alive', started.filter(alive), 'tmp removed');
}
