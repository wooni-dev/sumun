// [NET-15] E916 실제 클라이언트 실측(O31): 실제 디버그 앱 + 기록 재생 수집기 + 실제 curl.exe(프록시 경유 — 앱이 살아 있는지)로
// 끝난 연결이 메인 목록에서 기록 패널로 옮겨지는지 화면 글자를 출력한다. 실제 ETW 줄은 일반 권한으로 못 받음(NET-7 E797 B) → 재생.
// 실행: node scripts/probe/net15-real.mjs
// 판정(계획 E916): 메인 줄 수 1 → KP 2 뒤 0, 기록 패널 1줄에 끝 시각 HH:MM:SS.
// 시험 재생 주소는 192.0.2.x만. 만드는 것은 임시 폴더뿐이고 끝에 지운다.
import { spawn } from 'node:child_process';
import { appExe, collectorExe, launch, replay, pipeName, proc, procEnd, IMG, dest } from '../../test/net/_net4d.mjs';
import { waitFor } from '../../test/core/_app.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000) } });
const curlExe = (args) => new Promise((r) => { const c = spawn('curl.exe', ['--max-time', '15', '-s', '-o', 'NUL', '-w', '%{http_code}', ...args]); let o = ''; c.stdout.on('data', (b) => { o += b; }); c.on('exit', (s) => r(`종료 ${s}, 코드 ${o}`)); });
const view = (m) => m.ev(`(() => {
  const txt = (sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent.replace(/\\s+/g, ' ').slice(0, 140));
  return { main: txt('[data-net-list] [data-conn]'), hist: txt('[data-net-history] [data-conn]'),
    histEnded: [...document.querySelectorAll('[data-net-history] [data-conn]')].map((e) => e.querySelector('[data-col=ended]')?.textContent ?? null),
    state: document.querySelector('[data-net-state]')?.textContent ?? '', count: document.querySelector('[data-net-history-count]')?.textContent ?? '' };
})()`);

const d = await dest();
const pipe = pipeName('n15real');
const app = await launch(appExe(), { pipe });
let col;
try {
  const m = await app.page('main');
  console.log(`curl.exe -x 프록시 → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/net15-real`])}`);
  col = await replay(collectorExe(), pipe, [proc(7500, IMG('notion.exe')), tcp(12, 7500, '192.0.2.50', 443, 0), tcp(10, 7500, '192.0.2.50', 443, 517)]);
  const a = await waitFor(async () => { const v = await view(m); return v.main.length ? v : null; }, 30000, '메인 줄');
  console.log(`끝 전: 메인 ${a.main.length}줄 ${JSON.stringify(a.main)} / 기록 ${a.hist.length}줄 / 상태 ${a.state} / 패널 수 ${a.count}`);
  col.add([procEnd(7500, IMG('notion.exe'))]);
  const b = await waitFor(async () => { const v = await view(m); return v.hist.length ? v : null; }, 10000, '기록 패널 줄');
  console.log(`KP 2 뒤: 메인 ${b.main.length}줄 / 기록 ${b.hist.length}줄 ${JSON.stringify(b.hist)} / 끝 칸 ${JSON.stringify(b.histEnded)} / 상태 ${b.state} / 패널 수 ${b.count}`);
  const ok = a.main.length === 1 && b.main.length === 0 && b.hist.length === 1 && /^\d{2}:\d{2}:\d{2}$/.test(String(b.histEnded[0]));
  console.log(`판정: ${ok ? 'OK' : 'FAIL'}`);
} finally {
  try { d.close?.(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
}
