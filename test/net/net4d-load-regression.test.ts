// [NET-4d] 회귀(제품 코드는 NET-4·NET-4b에 있음 — 구현 전에도 통과해야 정상, red 대상 아님 O9): 창 명령 지연·호출 비용·이벤트 폭주.
// 사례 docs/ai/net4b-cases.md B3·B12·B19, net4-cases A15, net-cases N28·N36.
// 기대 바꾼 것(progress.md [NET-4d] 계획 — O93): B3 상황마다 15초·GET 5회, B12 9,000줄, B19 20만 줄·상한 +80MiB. INFRA-40: B12 긍정 전제를 같은 실행 몫 대비로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor, sleep } from '../core/_app.mjs';
import {
  appExe, collectorExe, launch, cs, connsOf, lostOf, replay, proc, procEnd, tcp, IMG, nthConn, dest, median,
  sampleCommands, sampleGets, proxyGet, workingSetMB, pipeName, countingFake, busyFake,
} from './_net4d.mjs';

const MS = 15000;

// 한 상황: 창 안 0.2초마다 세 명령 + 같은 시간 GET 5회
async function measure(app, m, d, tag) {
  const [c, g] = await Promise.all([sampleCommands(m, MS), sampleGets(app.port, d.port, 5, 2500, tag)]);
  return { ...c, gets: g };
}
const fmt = (x) => `명령 중앙값 proxy ${median(x.proxy).toFixed(1)}·flows ${median(x.flows).toFixed(1)}·col ${median(x.col).toFixed(1)}ms, 최대 ${Math.max(...x.proxy, ...x.flows, ...x.col).toFixed(1)}ms, GET 중앙값 ${median(x.gets).toFixed(1)}ms(${x.gets.map((v) => v.toFixed(0)).join(',')})`;

test('d1 B3·A15: 바쁨(231)·받자마자 끊기·줄 폭주 중에도 창 명령 ≤ 1초, 중앙값 ≤ 기준선 + 50ms, GET 중앙값 ≤ 기준선 + 100ms', async () => {
  const exe = appExe();
  const d = await dest();
  const results = {};
  try {
    // 기준선: 시험 이름 없음(릴리스 이름 — 이 PC는 수집기 없음)
    {
      const app = await launch(exe);
      try {
        const m = await app.page('main');
        await waitFor(async () => (await cs(m)).startsWith('수집기 없음 ·'), 10000, '기준선 수집기 없음');
        results.base = await measure(app, m, d, 'base');
      } finally { await app.close(); }
    }
    // ⓐ 바쁨: 인스턴스 하나뿐인 가짜를 시험 클라이언트가 채워 둠
    {
      const name = pipeName('busy');
      const fake = await busyFake(name);
      const app = await launch(exe, { pipe: name });
      try {
        assert.notEqual(fake.probe, 'opened', `긍정 전제: 다른 클라이언트 열기가 바쁨으로 실패(${fake.probe})`);
        const m = await app.page('main');
        await waitFor(async () => (await cs(m)).startsWith('수집기 바쁨 ·'), 10000, '바쁨 상황에서 수집기 바쁨');
        results.busy = await measure(app, m, d, 'busy');
        assert.ok(results.busy.last.startsWith('수집기 바쁨'), `상황 유지: ${results.busy.last}`);
      } finally { await app.close(); await fake.close(); }
    }
    // ⓑ 받자마자 끊는 가짜(다른 실행 파일 — 판정 거부 전에 끊김)
    {
      const name = pipeName('churn');
      const fake = await countingFake(name, { closeAtOnce: true });
      const app = await launch(exe, { pipe: name });
      try {
        const m = await app.page('main');
        await waitFor(async () => fake.accepted() >= 1, 10000, '가짜가 앱 연결을 받음');
        const a0 = fake.accepted();
        results.churn = await measure(app, m, d, 'churn');
        assert.ok(fake.accepted() - a0 >= 5, `긍정 전제: 재는 동안 앱이 계속 다시 염(${fake.accepted() - a0})`);
      } finally { await app.close(); await fake.close(); }
    }
    // ⓒ 줄 폭주: 디버그 수집기에 재는 동안 1초마다 1만 줄씩 덧붙임(처음 10만 줄)
    {
      const name = pipeName('flood');
      let n = 0;
      const chunk = (k) => { const out = []; for (let i = 0; i < k; i++, n++) out.push(i % 2 ? procEnd(100000 + n, IMG('f.exe')) : proc(100000 + n, IMG('f.exe'))); return out; };
      const col = await replay(collectorExe(), name, (w) => { w(proc(9000, IMG('flood.exe'))); w(tcp(9000, '192.0.2.30', 80)); for (const e of chunk(100000)) w(e); });
      const app = await launch(exe, { pipe: name });
      let feeding = true;
      try {
        const m = await app.page('main');
        await waitFor(async () => (await cs(m)).startsWith('연결됨 ·'), 30000, '폭주 상황 연결됨');
        const feeder = (async () => { while (feeding) { col.add(chunk(10000)); await sleep(1000); } })();
        results.flood = await measure(app, m, d, 'flood');
        feeding = false;
        await feeder;
        assert.ok(results.flood.last.startsWith('연결됨'), `상황 유지: ${results.flood.last}`);
      } finally { feeding = false; await app.close(); await col.close(); }
    }
  } finally {
    d.close();
  }
  const b = results.base;
  for (const k of ['busy', 'churn', 'flood']) {
    const x = results[k];
    const all = [...x.proxy, ...x.flows, ...x.col];
    assert.ok(all.length >= 3 * 40, `${k}: 표본 수 ${all.length}`);
    assert.ok(Math.max(...all) <= 1000, `${k}: 모든 명령 ≤ 1초 — ${fmt(x)}`);
    for (const c of ['proxy', 'flows', 'col']) {
      assert.ok(median(x[c]) <= median(b[c]) + 50, `${k}: ${c} 중앙값 ≤ 기준선 + 50ms — ${fmt(x)} / 기준선 ${fmt(b)}`);
    }
    assert.ok(x.gets.every(Number.isFinite), `${k}: GET 모두 성공 — ${fmt(x)}`);
    assert.ok(median(x.gets) <= median(b.gets) + 100, `${k}: GET 중앙값 ≤ 기준선 + 100ms — ${fmt(x)} / 기준선 ${fmt(b)}`);
  }
  console.log(`[d1] 기준선 ${fmt(b)}\n[d1] 바쁨 ${fmt(results.busy)}\n[d1] 끊기 ${fmt(results.churn)}\n[d1] 폭주 ${fmt(results.flood)}`);
});

// 창 안에서 collector_state를 n번 차례로 부른 지연 중앙값(ms)
async function stateMedian(m, n) {
  const r = await m.ev(`(async () => { const inv = window.__TAURI_INTERNALS__.invoke; const a = []; for (let i = 0; i < ${n}; i++) { const t = performance.now(); await inv('collector_state'); a.push(performance.now() - t); } a.sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; })()`, 60000);
  assert.equal(typeof r, 'number', `지연 표본: ${r}`);
  return r;
}

test('d2 B12·L9: 상태 명령 비용이 줄 수에 비례하지 않음(0줄·9,000줄 중앙값 차 ≤ 5ms), 초당 1,000번 호출 중에도 수집·GET·메모리 그대로', async () => {
  const exe = appExe();
  const d = await dest();
  const name = pipeName('cost');
  const app = await launch(exe, { pipe: name });
  let col;
  try {
    const m = await app.page('main');
    await waitFor(async () => (await cs(m)).startsWith('수집기 없음 ·'), 10000, '0줄 상태');
    const zero = await stateMedian(m, 200);
    col = await replay(collectorExe(), name, (w) => { w(proc(7000, IMG('many.exe'))); for (let i = 0; i < 9000; i++) w(nthConn(7000, i)); });
    await waitFor(async () => connsOf(await cs(m)) === 9000, 60000, '9,000줄 보관');
    const full = await stateMedian(m, 200);
    assert.ok(full - zero <= 5, `중앙값 차 ≤ 5ms: 0줄 ${zero.toFixed(2)}ms, 9,000줄 ${full.toFixed(2)}ms`);
    // 초당 1,000번 호출 10초
    const getBase = await sampleGets(app.port, d.port, 5, 300, 'cost-base');
    // 긍정 전제 기준선(O43, INFRA-40): 같은 실행에서 기다림 없이 10개 묶음을 2초 부른 수 — 이 PC에서 앱이 받아 줄 몫
    const cap = await m.ev(`(async () => { const inv = window.__TAURI_INTERNALS__.invoke; let n = 0; const end = performance.now() + 2000; while (performance.now() < end) { await Promise.all(Array.from({ length: 10 }, () => inv('collector_state'))); n += 10; } return n; })()`, 60000);
    assert.equal(typeof cap, 'number', `몫 기준선: ${cap}`);
    const ws0 = workingSetMB(app.pid);
    const burst = m.ev(`(async () => {
      const inv = window.__TAURI_INTERNALS__.invoke; let n = 0; let max = 0; let bad = 0;
      const end = performance.now() + 10000;
      while (performance.now() < end) {
        const t = performance.now();
        const rs = await Promise.all(Array.from({ length: 10 }, () => { const s = performance.now(); return inv('collector_state').then((v) => { max = Math.max(max, performance.now() - s); return v; }); }));
        n += rs.length; bad += rs.filter((v) => typeof v !== 'string').length;
        const w = 10 - (performance.now() - t); if (w > 0) await new Promise((r) => setTimeout(r, w));
      }
      return { n, max, bad };
    })()`, 60000);
    let wsMax = ws0;
    const side = (async () => {
      const gets = [];
      for (let k = 0; k < 10; k++) {
        col.add(Array.from({ length: 5 }, (_, j) => nthConn(7000, 9000 + k * 5 + j)));
        if (k % 2 === 0) gets.push(await proxyGet(app.port, d.port, `/cost-burst-${k}`));
        wsMax = Math.max(wsMax, workingSetMB(app.pid));
        await sleep(900);
      }
      return gets;
    })();
    const [b, gets] = await Promise.all([burst, side]);
    assert.ok(b && typeof b === 'object', `호출 결과: ${b}`);
    console.log(`[d2] 0줄 ${zero.toFixed(2)}ms, 9,000줄 ${full.toFixed(2)}ms, 10초 호출 ${b.n}번(몫 2초 ${cap}번, 최대 ${b.max.toFixed(1)}ms, 글자 아님 ${b.bad}), GET 기준 ${median(getBase).toFixed(1)}ms·도중 ${median(gets).toFixed(1)}ms, 작업 집합 ${ws0.toFixed(1)} → 최대 ${wsMax.toFixed(1)}MB`);
    // INFRA-40: 원래 "≥ 5,000번" 고정 — 앱 명령 몫이 PC 상태에 따라 10초 약 4,400번까지 내려가 기준선 대비로 바꿈(progress.md [INFRA-40])
    assert.ok(b.n >= 1000 && b.n >= cap * 5 * 0.5, `긍정 전제: 앱 몫의 절반 이상 부름(${b.n}번 — 몫 2초 ${cap}번 × 5 × 0.5, 바닥 1,000, 목표 1만)`);
    assert.equal(b.bad, 0, '응답 모두 글자');
    await waitFor(async () => connsOf(await cs(m)) === 9050, 10000, '호출 중 덧붙인 표식 50줄 모두 보관');
    assert.ok(gets.every(Number.isFinite) && median(gets) <= median(getBase) + 100, `GET 중앙값 ≤ 기준 + 100ms: ${median(getBase).toFixed(1)} → ${median(gets).toFixed(1)}`);
    assert.ok(wsMax <= ws0 + 16, `작업 집합 ≤ 기준 + 16MiB: ${ws0.toFixed(1)} → ${wsMax.toFixed(1)}`);
  } finally {
    try { if (col) await col.close(); } finally { d.close(); await app.close(); }
  }
});

test('d3 B19·N28: 20만 줄 폭주 동안 작업 집합 ≤ 빈 표 + 80MiB, 명령 ≤ 1초, 끝 표식까지 받음', async () => {
  const exe = appExe();
  const name = pipeName('burst');
  const col = await replay(collectorExe(), name, [proc(8000, IMG('base.exe')), ...[1, 2, 3, 4, 5].map((k) => tcp(8000, `192.0.2.${40 + k}`, 80))]);
  const app = await launch(exe, { pipe: name });
  try {
    const m = await app.page('main');
    await waitFor(async () => { const v = await cs(m); return v.startsWith('연결됨 ·') && connsOf(v) === 5; }, 30000, '연결됨·연결 5');
    await sleep(2000);
    const ws0 = workingSetMB(app.pid);
    let wsMax = ws0;
    let n = 0;
    // 1만 줄 덩이 20개: 프로세스 시작·끝 5,000 + 같은 연결 5개의 크기 줄 5,000
    const chunk = () => {
      const out = [];
      for (let i = 0; i < 5000; i++, n++) out.push(i % 2 ? procEnd(200000 + n, IMG(`p${n}.exe`)) : proc(200000 + n, IMG(`p${n}.exe`)));
      for (let i = 0; i < 5000; i++) out.push(tcp(8000, `192.0.2.${41 + (i % 5)}`, 80, 50000 + (8000 % 1000), 100));
      return out;
    };
    const probe = sampleCommands(m, 20000, 200);
    for (let k = 0; k < 20; k++) {
      col.add(chunk());
      wsMax = Math.max(wsMax, workingSetMB(app.pid));
    }
    // 폭주를 다 받아 줄 수가 2초 동안 그대로일 때까지(크기 줄이 새 줄을 만들 수 있어 수를 미리 정하지 않음 — 실측 net4d-flood)
    let before = -1;
    let stableSince = Date.now();
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      wsMax = Math.max(wsMax, workingSetMB(app.pid));
      const v = connsOf(await cs(m));
      if (v !== before) { before = v; stableSince = Date.now(); } else if (Date.now() - stableSince >= 2000) break;
      await sleep(500);
    }
    col.add([tcp(8000, '192.0.2.99', 80)]);
    const t1 = Date.now();
    while (Date.now() - t1 < 5000) { wsMax = Math.max(wsMax, workingSetMB(app.pid)); await sleep(1000); }
    const c = await probe;
    const end = await waitFor(async () => { const v = await cs(m); return connsOf(v) === before + 1 || lostOf(v) > 0 ? v : null; }, 30000, `끝 표식 보관(줄 ${before} + 1, 또는 놓친 수 > 0)`);
    await sleep(3000);
    const again = await cs(m);
    assert.equal(connsOf(again), connsOf(end), `끝난 뒤 줄 수 일정: ${end} → ${again}`);
    const all = [...c.proxy, ...c.flows, ...c.col];
    console.log(`[d3] 작업 집합 ${ws0.toFixed(1)} → 최대 ${wsMax.toFixed(1)}MB, 명령 최대 ${Math.max(...all).toFixed(1)}ms(표본 ${all.length}), 끝 ${end}`);
    assert.ok(Math.max(...all) <= 1000, `폭주 중 명령 ≤ 1초: 최대 ${Math.max(...all).toFixed(1)}ms`);
    assert.ok(wsMax <= ws0 + 80, `작업 집합 ≤ 빈 표 + 80MiB: ${ws0.toFixed(1)} → ${wsMax.toFixed(1)}`);
  } finally {
    try { await col.close(); } finally { await app.close(); }
  }
});
