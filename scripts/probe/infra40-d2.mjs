// [INFRA-40] 실측: net4d-load-regression d2 긍정 전제("10초 호출 ≥ 5,000번")가 2026-12-11부터 이 PC에서 4,220~4,530번으로 실패하는 원인 가리기.
// 앱 화면(WebView2) 안에서 잰다 — node 쪽 타이머(scripts/probe/net3h-timer.mjs)는 앱 화면의 타이머를 보여 주지 못함(NET-3h E820 기록).
// 실행: node scripts/probe/infra40-d2.mjs  (디버그 앱·수집기를 빌드해 띄움, 끝나면 정리)
// 출력: JSON 한 줄 —
//   timer: 화면 안 setTimeout(1) 200번 중앙값·최소·최대(ms)
//   noop: d2와 같은 반복(10개 묶음 + 10ms 채우기)을 명령 없이(Promise.resolve) 3초 — 타이머만으로 낼 수 있는 묶음 수
//   z / f: 0줄 / 9,000줄에서
//     serial: collector_state 차례로 200번 지연 중앙값(ms)
//     paced: d2와 같은 반복 3초 — 호출 수, 묶음 하나 걸린 시간 중앙값(ms), 채우기 기다림을 건넌 묶음 비율
//     free: 기다림 없이 10개 묶음을 잇달아 3초 — 호출 수(앱이 받아 줄 수 있는 몫)
import os from 'node:os';
import { waitFor } from '../../test/core/_app.mjs';
import { appExe, collectorExe, launch, cs, connsOf, replay, proc, IMG, nthConn, pipeName } from '../../test/net/_net4d.mjs';

const timer = (m) => m.ev(`(async () => {
  const a = [];
  for (let i = 0; i < 200; i++) { const s = performance.now(); await new Promise((r) => setTimeout(r, 1)); a.push(performance.now() - s); }
  a.sort((x, y) => x - y);
  return { med: +a[100].toFixed(2), min: +a[0].toFixed(2), max: +a[199].toFixed(2) };
})()`, 60000);

const serial = (m) => m.ev(`(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke; const a = [];
  for (let i = 0; i < 200; i++) { const t = performance.now(); await inv('collector_state'); a.push(performance.now() - t); }
  a.sort((x, y) => x - y); return +a[100].toFixed(2);
})()`, 60000);

// d2 반복과 같은 꼴. call: 'inv' 또는 'noop', wait: 10ms 채우기 여부
const loop = (m, call, wait) => m.ev(`(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const one = ${call === 'noop' ? '() => Promise.resolve(\'x\')' : '() => inv(\'collector_state\')'};
  let n = 0, waited = 0, batches = 0; const dur = [];
  const end = performance.now() + 3000;
  while (performance.now() < end) {
    const t = performance.now();
    await Promise.all(Array.from({ length: 10 }, one));
    n += 10; batches++; dur.push(performance.now() - t);
    ${wait ? 'const w = 10 - (performance.now() - t); if (w > 0) { waited++; await new Promise((r) => setTimeout(r, w)); }' : ''}
  }
  dur.sort((x, y) => x - y);
  return { n, batches, batchMed: +dur[Math.floor(dur.length / 2)].toFixed(2), waitedRatio: +(waited / batches).toFixed(2) };
})()`, 60000);

const out = { cpu: os.cpus()[0]?.model, speedMHz: os.cpus()[0]?.speed, freeMB: Math.round(os.freemem() / 2 ** 20) };
const pipe = pipeName('i40');
const app = await launch(appExe(), { pipe });
let col;
try {
  const m = await app.page('main');
  await waitFor(async () => (await cs(m)).startsWith('수집기 없음 ·'), 10000, '0줄 상태');
  out.timer = await timer(m);
  out.noop = await loop(m, 'noop', true);
  out.z = { serial: await serial(m), paced: await loop(m, 'inv', true), free: await loop(m, 'inv', false) };
  col = await replay(collectorExe(), pipe, (w) => { w(proc(7000, IMG('many.exe'))); for (let i = 0; i < 9000; i++) w(nthConn(7000, i)); });
  await waitFor(async () => connsOf(await cs(m)) === 9000, 60000, '9,000줄 보관');
  out.f = { serial: await serial(m), paced: await loop(m, 'inv', true), free: await loop(m, 'inv', false) };
} finally {
  try { if (col) await col.close(); } finally { await app.close(); }
}
console.log(JSON.stringify(out));
