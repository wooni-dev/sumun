// [NET-7] E874 실제 클라이언트 실측(O31): 실제 디버그 앱 + 기록 재생 수집기 + 실제 curl.exe로 연결 칸의 시작 시각을 본다.
// 실행: node scripts/probe/net7-real.mjs
// 판정(계획 E874): started 칸이 실행 시각 ±5초의 HH:MM:SS, 크기 이벤트 뒤에도 같은 글자.
// 시험 재생 주소는 192.0.2.x만. 만드는 것은 임시 폴더뿐이고 끝에 지운다.
import { spawn } from 'node:child_process';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG, dest } from '../../test/net/_net4d.mjs';
import { waitFor, sleep } from '../../test/core/_app.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000) } });
const two = (n) => String(n).padStart(2, '0');
const hms = (ms) => { const t = new Date(ms); return `${two(t.getHours())}:${two(t.getMinutes())}:${two(t.getSeconds())}`; };
const curlExe = (args) => new Promise((r) => { const c = spawn('curl.exe', ['--max-time', '15', '-s', '-o', 'NUL', '-w', '%{http_code}', ...args]); let o = ''; c.stdout.on('data', (b) => { o += b; }); c.on('exit', (s) => r(`종료 ${s}, 코드 ${o}`)); });
const rows = (m) => m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ prog: e.dataset.prog, sent: e.dataset.sent, started: e.dataset.started,
  col: e.querySelector('[data-col=started]')?.textContent, text: e.textContent.replace(/\\s+/g, ' ').slice(0, 120) }))`);

const d = await dest();
const pipe = pipeName('n7real');
const app = await launch(appExe(), { pipe });
let col;
try {
  const m = await app.page('main');
  console.log(`curl.exe -x 프록시 → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/net7-real`])}`);
  const t0 = Date.now();
  col = await replay(collectorExe(), pipe, [proc(7500, IMG('curl.exe')), tcp(12, 7500, '192.0.2.50', 80, 0)]);
  const a = await waitFor(async () => (await rows(m)).find((r) => r.prog === 'curl.exe') ?? null, 30000, '연결 줄');
  const t1 = Date.now();
  console.log(`실행 시각 ${hms(t0)}~${hms(t1)} (${t0}~${t1})`);
  console.log(`처음: ${JSON.stringify(a)}`);
  await sleep(2000);
  col.add([tcp(10, 7500, '192.0.2.50', 80, 86), tcp(11, 7500, '192.0.2.50', 80, 935)]);
  const b = await waitFor(async () => (await rows(m)).find((r) => r.prog === 'curl.exe' && r.sent === '86') ?? null, 10000, '크기 반영');
  console.log(`크기 뒤: ${JSON.stringify(b)}`);
  const s = Number(a.started);
  const within = Math.abs(s - t0) <= 5000 && /^\d{2}:\d{2}:\d{2}$/.test(String(a.col)) && a.col === hms(s);
  console.log(`판정: ±5초·HH:MM:SS ${within ? 'OK' : 'FAIL'}, 크기 뒤 같은 글자 ${b.col === a.col && b.started === a.started ? 'OK' : 'FAIL'}`);
} finally {
  try { d.close?.(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
}
