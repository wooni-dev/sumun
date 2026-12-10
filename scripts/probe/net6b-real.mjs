// [NET-6b] E805 실제 클라이언트 실측(O31): 디버그 앱 + 재생 수집기 + 프록시를 거친 실제 curl.exe로 main 화면의
// HTTP 줄, 연결 줄의 중계 칸(앱 자신의 PID만 "프록시 중계" — D-V2), 프로그램 합계(D-V7) 글자를 기록한다.
// 실행: node scripts/probe/net6b-real.mjs
// 재생 사건: curl.exe(pid 6000)가 프록시로 연결, 앱 자신의 PID가 바깥(192.0.2.10:80)으로 연결(프록시 중계 흉내),
//   이름만 같은 %TEMP% sumun.exe(pid 6002)의 연결. 시험 재생 주소는 192.0.2.x만. 만드는 것은 임시 폴더뿐이고 끝에 지운다.
import { spawn, spawnSync } from 'node:child_process';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG, dest } from '../../test/net/_net4d.mjs';
import { waitFor, sleep } from '../../test/core/_app.mjs';

const t0 = Date.now();
const log = (s) => console.log(`[${String(Date.now() - t0).padStart(6)}ms] ${s}`);
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000) } });
const conn = (pid, addr, port, sent, recv) => [tcp(12, pid, addr, port, 0), tcp(10, pid, addr, port, sent), tcp(11, pid, addr, port, recv)];

const view = (m) => m.ev(`({
  state: document.querySelector('[data-net-state]')?.textContent,
  http: [...document.querySelectorAll('[data-flow]')].map((e) => e.textContent.slice(0, 120)),
  conns: [...document.querySelectorAll('[data-conn]')].map((e) => ({ relay: e.dataset.relay ?? null,
    cols: Object.fromEntries([...e.querySelectorAll('[data-col]')].map((c) => [c.dataset.col, c.innerText.slice(0, 120)])) })),
  progs: [...document.querySelectorAll('[data-prog-sum]')].map((e) => Object.fromEntries([...e.querySelectorAll('[data-col]')].map((c) => [c.dataset.col, c.innerText.slice(0, 120)]))),
})`);
const curlExe = (args) => new Promise((r) => { const c = spawn('curl.exe', ['--max-time', '15', ...args]); let o = ''; c.stdout.on('data', (b) => { o += b; }); c.on('exit', (status) => r({ status, stdout: o })); });
const left = () => spawnSync('tasklist.exe', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => /^"sumun(-collector)?\.exe"/i.test(l)).length;

const d = await dest();
const pipe = pipeName('n6breal');
const app = await launch(appExe(), { pipe });
let col;
try {
  const m = await app.page('main');
  log(`앱 pid ${app.pid}, 프록시 ${app.port}, 목적지 ${d.port}`);
  col = await replay(collectorExe(), pipe, [
    proc(6000, IMG('curl.exe')), ...conn(6000, '192.0.2.9', 80, 90, 300),
    ...conn(app.pid, '192.0.2.10', 80, 120, 450),
    proc(6002, '\\Device\\HarddiskVolume3\\Users\\me\\AppData\\Local\\Temp\\sumun.exe'), ...conn(6002, '192.0.2.11', 443, 1, 2),
  ]);
  const r = await curlExe(['-s', '-o', 'NUL', '-w', '%{http_code}', '-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/net6b-real`]);
  log(`curl.exe -x 프록시 → 종료 ${r.status}, 코드 ${r.stdout}`);
  await waitFor(async () => { const v = await view(m); return v.conns.length >= 3 && v.http.length >= 1 && v.progs.length >= 3; }, 30000, 'HTTP 줄·연결 줄 3·합계 3');
  await sleep(1500);
  log(`화면 ${JSON.stringify(await view(m), null, 1)}`);
} finally {
  if (col) await col.close();
  await app.close();
  d.close?.();
}
log(`끝난 뒤 sumun·sumun-collector 남음 ${left()}`);
