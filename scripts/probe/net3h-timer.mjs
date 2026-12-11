// NET-3h E820 진단 — PC 타이머 정밀도: setTimeout(1)이 실제로 몇 ms 걸리는지 200번 재서 중앙값을 낸다.
// net4d-load-regression d2의 "10초 호출 n번"은 묶음마다 setTimeout으로 10ms를 채우므로, 타이머가 15.6ms 단위면 n이 절반 가까이로 준다 [추측].
// 실행: node scripts/probe/net3h-timer.mjs
const a = [];
const t0 = performance.now();
await new Promise((done) => {
  (function f() {
    const s = performance.now();
    setTimeout(() => {
      a.push(performance.now() - s);
      if (a.length < 200) f(); else done();
    }, 1);
  })();
});
a.sort((x, y) => x - y);
console.log(`setTimeout(1) 중앙값 ${a[100].toFixed(2)}ms, 최소 ${a[0].toFixed(2)}ms, 최대 ${a[199].toFixed(2)}ms, 200번 합계 ${(performance.now() - t0).toFixed(0)}ms`);
