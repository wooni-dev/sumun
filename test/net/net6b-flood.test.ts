// [NET-6b] 새 동작(실제 디버그 앱 + 기록 재생 수집기, CDP): 긴 이름 연결 줄 1만 개 폭주 때 화면(docs/ai/net6-cases.md V5·V11 앱 부분).
// 실측(e73c1c8 scripts/probe/net6b-diag.mjs): 긴 이름 줄 500개를 한 번에 그리면 긴 작업 92~164ms(짧은 이름은 0) → 화면은 한 작업에 100줄까지만 그린다.
// 주 검사는 결정적 지표(O43): 한 작업(MutationObserver 콜백 한 번)에 다시 그린 연결 줄 수 ≤ 100. 사례 기대(긴 작업 ≤ 200ms)도 함께 본다.
// 입력 바꾼 것(progress.md [NET-6b] 계획 — O93): 이름은 1023자 중 32자마다 하나만 NUL·RLO, 놓친·계정 모름은 재생으로 못 만듦(Rust net6_conns v11이 덮음).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from '../core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG } from './_net4d.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const kn = (id, pid, i, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(`192.0.2.${1 + (i % 200)}`), saddr: ip4('192.0.2.250'), dport: be16(80), sport: be16(20000 + Math.floor(i / 200)) } });
const dns = (pid, name, addr) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: `${addr};` } });
const ch = (...cps) => String.fromCharCode(...cps);
const LONG = (() => {
  const a = [];
  for (let k = 0; k < 1019; k++) a.push(k % 32 === 31 ? ((k >> 5) % 2 ? ch(0x202e) : ch(0)) : 'L');
  return `${a.join('')}.exe`;
})();
const PID = 7000;
const FLOOD = 10050;

let app, m, col;
const netState = async () => String((await m.ev('document.querySelector("[data-net-state]")?.textContent ?? null')) ?? '');

before(async () => {
  const pipe = pipeName('n6bf');
  app = await launch(appExe(), { pipe });
  m = await app.page('main');
  await waitFor(async () => String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('켜짐'), 20000, 'main 켜짐');
  // 긴 작업과 "한 콜백에 다시 그린 줄 수"(li[data-conn]의 자식 바꿈 기록 수)를 센다
  await m.ev(`(() => { window.__lt = { max: 0, ok: PerformanceObserver.supportedEntryTypes.includes('longtask') };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.max = Math.max(window.__lt.max, e.duration); }).observe({ type: 'longtask' });
    window.__draw = { max: 0, total: 0 };
    new MutationObserver((rs) => { let n = 0; for (const r of rs) if (r.type === 'childList' && r.target.matches?.('li[data-conn]')) n++; window.__draw.total += n; window.__draw.max = Math.max(window.__draw.max, n); })
      .observe(document.querySelector('[data-net-list]'), { subtree: true, childList: true });
    return true; })()`);
  col = await replay(collectorExe(), pipe, (write) => {
    write(proc(PID, IMG(LONG)));
    for (let a = 1; a <= 200; a++) write(dns(PID, `${'a'.repeat(240)}.example`, `192.0.2.${a}`));
    for (let i = 0; i < FLOOD; i++) write(kn(12, PID, i, 0));
    // 형이 틀린 이벤트 5개(버린 5)
    for (let k = 0; k < 5; k++) write({ provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4, data: { PID: 'x' } });
  });
});

after(async () => {
  try { if (col) await col.close(); } finally { if (app) await app.close(); }
});

test('V5·V11: 긴 이름 1만 줄 폭주 — 한 작업에 100줄까지만 그림·긴 작업 ≤ 200ms, 몫마다 500줄·4MiB 이하·모두 받음, 지운 줄 50·버린 5', async () => {
  await waitFor(async () => { const s = await netState(); return s.includes('지운 줄 50') && s.includes('버린 5'); }, 120000, '지운 줄 50·버린 5');
  await waitFor(async () => Number(await m.ev('document.querySelectorAll("[data-conn]").length')) === 10000, 120000, '창의 연결 줄 1만 개');
  const draw = await m.ev('window.__draw');
  assert.equal(draw?.total >= 10000, true, `긍정 전제: 그린 줄을 셈: ${JSON.stringify(draw)}`);
  assert.equal(draw.max <= 100, true, `한 작업에 다시 그린 줄 ≤ 100: ${JSON.stringify(draw)}`);
  const lt = await m.ev('window.__lt');
  assert.equal(lt?.ok, true, `긍정 전제: 긴 작업을 셀 수 있음: ${JSON.stringify(lt)}`);
  assert.equal(lt.max <= 200, true, `긴 작업 최대 ≤ 200ms: ${JSON.stringify(lt)}`);
  // 응답 상한·이어 받기(창 안에서 처음부터)
  const r = await m.ev(`(async () => {
    const inv = window.__TAURI_INTERNALS__.invoke;
    let after = 0, pages = 0, maxRows = 0, maxBytes = 0, minId = Infinity; const ids = new Set();
    for (let k = 0; k < 2000; k++) {
      const p = await inv('conns_since', { q: { after } });
      if (!p.rows.length) break;
      pages++; maxRows = Math.max(maxRows, p.rows.length); maxBytes = Math.max(maxBytes, new Blob([JSON.stringify(p)]).size);
      for (const x of p.rows) { ids.add(x.id); minId = Math.min(minId, x.id); if (x.rev > after) after = x.rev; }
    }
    return { pages, maxRows, maxBytes, n: ids.size, minId };
  })()`, 180000);
  assert.equal(r?.pages >= 20 && r.maxRows <= 500 && r.maxBytes <= 4 * 1024 * 1024, true, `몫 상한(여러 몫): ${JSON.stringify(r)}`);
  assert.equal(`${r.n}/${r.minId}`, '10000/51', `모든 줄을 한 번씩, 지운 줄은 id 1~50: ${JSON.stringify(r)}`);
  assert.equal(await m.ev('document.querySelector(\'[data-conn="50"]\') === null && document.querySelector(\'[data-conn="51"]\') !== null'), true, '창에서도 id 50 없음·51 있음');
  const s = await netState();
  for (const k of ['지운 줄 50', '버린 5', '연결 10000']) assert.equal(s.includes(k), true, `${k}: ${s}`);
});
