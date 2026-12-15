// [NET-15] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP): 끝난 연결은 기록 패널로(progress.md "[NET-15] 계획" D-H1·D-H3·D-H6)
// 화면 계약: 메인 목록 [data-net-list]에는 살아 있는 줄만. 끝난 줄은 [data-net-history] 안의 li[data-conn](id 그대로)에
// data-ended(유닉스 밀리초)와 [data-col=ended] "HH:MM:SS". 상태 "연결 N"의 N = 살아 있는 줄 수. 시험 주소는 TEST-NET(192.0.2.x)만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, procEnd, IMG } from './_net4d.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const kn = (id, pid, addr, port, size, sport) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(sport) } });
const pad = (n) => String(n).padStart(2, '0');
const hms = (ms) => { const t = new Date(ms); return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`; };
const RLO = String.fromCodePoint(0x202e);

const view = (m) => m.ev(`(() => {
  const pick = (sel) => [...document.querySelectorAll(sel)].map((e) => ({ id: e.dataset.conn, pid: e.dataset.pid, prog: e.dataset.prog,
    ended: e.dataset.ended ?? null, col: e.querySelector('[data-col=ended]')?.textContent ?? null, text: e.textContent }));
  return { main: pick('[data-net-list] [data-conn]'), hist: pick('[data-net-history] [data-conn]'),
    state: document.querySelector('[data-net-state]')?.textContent ?? '' };
})()`);

test('NET-15 프로그램 끝: 줄이 메인에서 기록 패널로(data-ended·끝 시각 칸), 상태 연결 0, 숨은 문자 표시 그대로', async () => {
  const pipe = pipeName('n15a');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    const img = IMG(`no${RLO}tion.exe`);
    col = await replay(collectorExe(), pipe, [proc(7500, img), kn(12, 7500, '192.0.2.50', 443, 0, 50100)]);
    await waitFor(async () => ((await view(m))?.main ?? []).some((x) => x.pid === '7500') || null, 30000, '긍정 전제: pid 7500 줄이 메인에');
    const t0 = Date.now();
    col.add([procEnd(7500, img)]);
    const v = await waitFor(async () => { const s = await view(m); return s && s.hist.some((x) => x.pid === '7500') ? s : null; }, 10000, 'KP 2 뒤 기록 패널에 그 줄');
    const t1 = Date.now();
    const h = v.hist.find((x) => x.pid === '7500');
    assert.equal(v.main.some((x) => x.pid === '7500'), false, `메인에서 빠짐: ${JSON.stringify(v.main)}`);
    const e = Number(h.ended);
    assert.equal(Number.isFinite(e) && e >= t0 - 1000 && e <= t1 + 1000, true, `data-ended ${h.ended}는 [${t0}, ${t1}] 안(±1초)`);
    assert.equal(h.col, hms(e), `끝 시각 칸 = data-ended의 지역 시각: ${h.col}`);
    assert.match(String(v.state), / · 연결 0 · /, `상태 연결 0(살아 있는 줄): ${v.state}`);
    assert.equal(String(h.text).includes('⟨U+202E⟩') && String(h.prog).includes('⟨U+202E⟩'), true, `기록 패널도 숨은 문자 표시: ${h.text}`);
  } finally {
    try { if (col) await col.close(); } finally { await app.close(); }
  }
});

test('NET-15 TCP 끊김(KN 13): 줄이 기록 패널로, 같은 연결이 다시 오면 메인에 새 줄', async () => {
  const pipe = pipeName('n15b');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    col = await replay(collectorExe(), pipe, [proc(7510, IMG('curl.exe')), kn(12, 7510, '192.0.2.51', 80, 0, 50200), kn(10, 7510, '192.0.2.51', 80, 120, 50200)]);
    const first = await waitFor(async () => ((await view(m))?.main ?? []).find((x) => x.pid === '7510') ?? null, 30000, '긍정 전제: pid 7510 줄이 메인에');
    col.add([kn(13, 7510, '192.0.2.51', 80, 0, 50200)]);
    await waitFor(async () => ((await view(m))?.hist ?? []).some((x) => x.id === first.id) || null, 10000, 'KN 13 뒤 그 줄이 기록 패널에');
    col.add([kn(12, 7510, '192.0.2.51', 80, 0, 50200)]);
    const v = await waitFor(async () => { const s = await view(m); return s && s.main.some((x) => x.pid === '7510') ? s : null; }, 10000, '같은 연결 다시 → 메인에 줄');
    const again = v.main.find((x) => x.pid === '7510');
    assert.notEqual(again.id, first.id, `새 줄(다른 data-conn): ${first.id} → ${again.id}`);
    assert.equal(v.hist.some((x) => x.id === first.id), true, '옛 줄은 기록 패널에 남음');
  } finally {
    try { if (col) await col.close(); } finally { await app.close(); }
  }
});
