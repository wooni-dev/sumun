// [NET-6b] 실측: 연결 줄 1만 개 폭주 때 main 창의 긴 작업이 어디서 나는지, conns_since를 얼마나 빨리 부를 수 있는지.
// test/net/net6b-load-regression.test.ts(커밋 전 판)의 R1(긴 작업 최대 270ms)·R3(5초 74번) 실패 원인을 가리려고.
// 실행: node scripts/probe/net6b-diag.mjs [--short]  (디버그 앱·수집기를 빌드해 띄움, 끝나면 정리)
//   --short: 프로그램 이름을 짧게(긴 이름·숨은 문자 몫을 가르려고)
// 출력: JSON 한 줄 — A 폭주 그리기 동안 긴 작업, B 창 안 이어 받기(JSON 변환) 동안 긴 작업, C 5초 부르기 횟수(after 0 / 최신)
import { waitFor, sleep } from '../../test/core/_app.mjs';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG } from '../../test/net/_net4d.mjs';

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const kn = (id, pid, i, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(`192.0.2.${1 + (i % 200)}`), saddr: ip4('192.0.2.250'), dport: be16(80), sport: be16(20000 + Math.floor(i / 200)) } });
const dns = (pid, name, addr) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: `${addr};` } });
const ch = (...cps) => String.fromCharCode(...cps);
const SHORT = process.argv.includes('--short');
const LONG = (() => {
  const a = [];
  for (let k = 0; k < 1019; k++) a.push(k % 32 === 31 ? ((k >> 5) % 2 ? ch(0x202e) : ch(0)) : 'L');
  return `${a.join('')}.exe`;
})();
const PID = 7000;
const FLOOD = 10050;

// 5초 동안 inflight개까지 겹쳐 conns_since를 부른 횟수와 그동안 proxy_state 최대 지연
const rate = (m, after, inflight) => m.ev(`(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const end = performance.now() + 5000;
  let calls = 0, n = 0, worst = 0;
  const fire = async () => { n++; try { await inv('conns_since', { q: { after: ${after} } }); calls++; } finally { n--; } };
  const sample = (async () => { while (performance.now() < end) { const t = performance.now(); await inv('proxy_state'); worst = Math.max(worst, performance.now() - t); await new Promise((r) => setTimeout(r, 100)); } })();
  while (performance.now() < end) { if (n < ${inflight}) fire(); await new Promise((r) => setTimeout(r, 5)); }
  await sample;
  while (n) await new Promise((r) => setTimeout(r, 20));
  return { calls, worstProxyMs: Math.round(worst) };
})()`, 120000);

const out = { short: SHORT };
const pipe = pipeName('n6bd');
const app = await launch(appExe(), { pipe });
let col;
try {
  const m = await app.page('main');
  await waitFor(async () => String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('켜짐'), 20000, 'main 켜짐');
  await m.ev(`(() => { window.__lt = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask' }); return true; })()`);
  const tA = await m.ev('performance.now()');
  col = await replay(collectorExe(), pipe, (write) => {
    write(proc(PID, IMG(SHORT ? 'short.exe' : LONG)));
    for (let a = 1; a <= 200; a++) write(dns(PID, `${'a'.repeat(240)}.example`, `192.0.2.${a}`));
    for (let i = 0; i < FLOOD; i++) write(kn(12, PID, i, 0));
  });
  await waitFor(async () => Number(await m.ev('document.querySelectorAll("[data-conn]").length')) === 10000, 120000, '창의 연결 줄 1만 개');
  await sleep(1000);
  const tB = await m.ev('performance.now()');
  const lt = (from, to) => m.ev(`window.__lt.filter(([s]) => s >= ${from} && s < ${to})`);
  out.A = { ms: Math.round(tB - tA), longtasks: await lt(tA, tB) };
  // B: 테스트처럼 창 안에서 처음부터 이어 받으며 JSON.stringify·Blob으로 잼
  const drain = await m.ev(`(async () => {
    const inv = window.__TAURI_INTERNALS__.invoke;
    let after = 0, pages = 0, maxBytes = 0, cost = 0;
    for (let k = 0; k < 2000; k++) {
      const p = await inv('conns_since', { q: { after } });
      if (!p.rows.length) break;
      pages++;
      const t = performance.now(); maxBytes = Math.max(maxBytes, new Blob([JSON.stringify(p)]).size); cost = Math.max(cost, performance.now() - t);
      for (const r of p.rows) if (r.rev > after) after = r.rev;
    }
    return { pages, maxBytes, maxStringifyMs: Math.round(cost), after };
  })()`, 180000);
  await sleep(1000);
  const tC = await m.ev('performance.now()');
  out.B = { ...drain, longtasks: await lt(tB, tC) };
  out.C = { after0_inflight4: await rate(m, 0, 4), latest_inflight4: await rate(m, drain.after, 4), latest_inflight1: await rate(m, drain.after, 1) };
  const tD = await m.ev('performance.now()');
  out.C.longtasks = await lt(tC, tD);
} catch (e) {
  out.error = String(e?.stack ?? e);
} finally {
  if (col) await col.close();
  await app.close();
}
console.log(JSON.stringify(out));
