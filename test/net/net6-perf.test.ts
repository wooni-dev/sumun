// [NET-6] O26 결함 재현(progress.md "[O26 결함] NET-6 화면이 창 명령을 느리게 함"): 연결 칸이 main 창의 다른 명령을 느리게 하지 않는다.
// 시간 대신 결정적 대리 지표(O43): P1 바뀐 것이 없으면 연결 칸 DOM 변경 0(긍정 전제: 멈춤을 바꾸면 변경이 잡힘),
// P2 연결 목록(최대 1만 줄)은 화면 밖 줄 배치를 건너뛴다(목록 contain, 줄 content-visibility).
// 근거 실측: net4d-load d2 호출 수 main 9,210 → NET-6 5,270, 진단 판 1(net.js 뺌) 9,280·판 2(상태 칸 바뀔 때만) 6,590·판 3(+목록 계산 줄임) 8,220.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor, sleep } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, invoke, proc, IMG } from './_net4d.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const conn = (pid, addr, port, sent, recv) => [tcp(12, pid, addr, port, 0), tcp(10, pid, addr, port, sent), tcp(11, pid, addr, port, recv)];
const EVENTS = [
  proc(6000, IMG('a.exe')), ...conn(6000, '192.0.2.30', 80, 10, 20),
  proc(6001, IMG('b.exe')), ...conn(6001, '192.0.2.31', 443, 30, 40),
  proc(6002, IMG('c.exe')), ...conn(6002, '192.0.2.32', 80, 50, 60),
];

let app, m, col;
before(async () => {
  const pipe = pipeName('n6p');
  app = await launch(appExe(), { pipe });
  m = await app.page('main');
  col = await replay(collectorExe(), pipe, EVENTS);
  await waitFor(async () => Number(await m.ev('document.querySelectorAll("[data-conn]").length')) >= 3, 30000, '연결 줄 3개');
});

after(async () => {
  try { if (col) await col.close(); } finally { if (app) await app.close(); }
});

test('P1: 바뀐 것이 없으면 연결 칸 DOM 변경 0(긍정 전제: 기록 멈춤을 바꾸면 변경이 잡힘)', async () => {
  await sleep(1000); // 줄이 다 그려진 뒤
  await m.ev(`(() => { window.__n6p = 0; const o = new MutationObserver((l) => { window.__n6p += l.length; });
    o.observe(document.querySelector('[data-net]'), { subtree: true, childList: true, characterData: true, attributes: true }); window.__n6pObs = o; return true; })()`);
  await sleep(3000); // tick(0.3초) 열 번쯤
  const idle = Number(await m.ev('window.__n6p'));
  assert.equal(await invoke(m, 'set_paused', { paused: true }), true, '긍정 전제: 기록 멈춤');
  await waitFor(async () => Number(await m.ev('window.__n6p')) > idle, 3000, '긍정 전제: 멈춤 표시가 DOM 변경으로 잡힘');
  await invoke(m, 'set_paused', { paused: false });
  assert.equal(idle, 0, `바뀐 것이 없는 3초 동안 연결 칸 DOM 변경 ${idle}번`);
});

test('P2: 연결 목록은 화면 밖 줄 배치를 건너뜀(목록 contain에 size·layout, 줄 content-visibility auto)', async () => {
  const r = await m.ev(`(() => { const l = document.querySelector('[data-net-list]'); const li = l.querySelector('[data-conn]');
    const c = getComputedStyle(l).contain; const bidi = getComputedStyle(li.querySelector('[data-col]')).unicodeBidi;
    return { contain: c, cv: getComputedStyle(li).contentVisibility, bidi }; })()`);
  assert.equal(r?.bidi, 'isolate', `긍정 전제: 계산된 스타일을 읽음 — ${JSON.stringify(r)}`);
  const c = String(r?.contain ?? '');
  assert.equal(c === 'strict' || (/\bsize\b/.test(c) && /\blayout\b/.test(c)), true, `목록 contain: ${c}`);
  assert.equal(r?.cv, 'auto', `줄 content-visibility: ${r?.cv}`);
});
