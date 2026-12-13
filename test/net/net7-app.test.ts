// [NET-7] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP): 연결 줄의 시작 시각 칸(progress.md "[NET-7] 계획" D-W1~D-W4)
// 화면 계약: li[data-conn]에 data-started(유닉스 밀리초 숫자), 안에 [data-col=started] "HH:MM:SS"(24시간·두 자리, PC 지역 시각).
// 시험 주소는 TEST-NET(192.0.2.x)만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor, sleep } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG } from './_net4d.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const pad = (n) => String(n).padStart(2, '0');
const hms = (ms) => { const t = new Date(ms); return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`; };

const rowsOf = (m) => m.ev(`[...document.querySelectorAll('[data-conn]')].map((e) => ({ pid: e.dataset.pid, sent: e.dataset.sent,
  started: e.dataset.started ?? null, col: e.querySelector('[data-col=started]')?.textContent ?? null }))`);

test('NET-7 시작 시각: 연결 줄에 data-started(재생 전후 시계 사이)와 HH:MM:SS 칸, 크기가 바뀌어도 그대로', async () => {
  const pipe = pipeName('n7');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    const t0 = Date.now();
    col = await replay(collectorExe(), pipe, [proc(7400, IMG('curl.exe')), tcp(12, 7400, '192.0.2.40', 80, 0)]);
    const first = await waitFor(async () => { const r = (await rowsOf(m)) ?? []; return r.find((x) => x.pid === '7400') ?? null; }, 30000, '긍정 전제: pid 7400 줄');
    const t1 = Date.now();
    const s = Number(first.started);
    assert.equal(Number.isFinite(s) && s >= t0 - 1000 && s <= t1 + 1000, true, `data-started ${first.started}는 재생 전후 [${t0}, ${t1}] 안(±1초)`);
    assert.match(String(first.col), /^\d{2}:\d{2}:\d{2}$/, `started 칸은 HH:MM:SS: ${first.col}`);
    assert.equal(first.col, hms(s), `칸 글자 = data-started의 지역 시각: ${first.col} / ${hms(s)}`);
    await sleep(1100);
    col.add([tcp(10, 7400, '192.0.2.40', 80, 55)]);
    const later = await waitFor(async () => { const r = (await rowsOf(m)) ?? []; return r.find((x) => x.pid === '7400' && x.sent === '55') ?? null; }, 10000, '긍정 전제: 크기 55 반영');
    assert.equal(later.started, first.started, `크기가 바뀌어도 data-started 그대로: ${first.started} → ${later.started}`);
    assert.equal(later.col, first.col, `크기가 바뀌어도 칸 글자 그대로: ${first.col} → ${later.col}`);
  } finally {
    try { if (col) await col.close(); } finally { await app.close(); }
  }
});
