// [WID-2b] 한 번만 실행 — 실제 앱을 직접 켜고(원격 디버깅·임시 웹뷰 폴더) 두 번째 실행은 spawn으로(창이 없으니 WebDriver를 쓰지 않음) — 새 동작
// 사례: docs/ai/wid2b-cases.md WP3·WP4·WP5·WP7·WP8·WP9·WP10·WP11·WP12·WP14·WP15·WP16, 오탐 WQ5·WQ6·WQ7, 결정 WR1~WR6 (가).
// - "첫 번째" = 127.0.0.1:P·[::1]:P를 듣는 PID(netstat), "두 번째" = 시험이 spawn한 PID.
// - 창 감시기(WP12): PowerShell 한 프로세스가 30ms마다 모든 최상위 창의 주인 PID를 모은다(한 번 읽기가 약 1초라 따로 부르면 짧은 창을 놓침 — 사례 §3 공통).
// - 첫 번째 멈춤(WP10)은 NtSuspendProcess로 한다. 도우미는 test/wid/_single.mjs.
// - 구현 전에도 통과하는 회귀(WP3·WP14 이름 선점·강제 종료 뒤, WP4·WP15 가짜 프록시)는 wid2b-app-regression.test.ts(O9·O15).
// - 이름 형식 Local\sumun-show-<포트>는 test/wid/wid2b_single.rs가 signal_name으로 고정한다.
// 실제 마우스·키 입력은 보내지 않는다(창은 WM_CLOSE만). 바깥 인터넷 없음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import net from 'node:net';
import { build, freePort, waitFor, curl, sleep, connectResult } from '../core/_app.mjs';
import { wins, byTitle, alive } from './_win.mjs';
import { x, NAME, IN_USE, hold, watch, watchedPids, owners, listensOf, start, killAll, all, state, rows, mainVisible, trays, hideMain, within, dest } from './_single.mjs';

test('WP11·WP12·WP16·WP5·WQ6: 같은 포트 두 번째는 창 없이 끝나고, 첫 번째 main만 보임(멈춤·줄·문서 그대로), 첫 번째는 계속 중계', async () => {
  const exe = build();
  const d = await dest();
  const port = await freePort();
  try {
    const first = await start(exe, [`--port=${port}`]);
    const m = await first.main();
    await waitFor(async () => String((await state(m)) ?? '').includes('켜짐'), 20000, '첫 번째 켜짐');
    await waitFor(async () => byTitle(wins(first.pid), 'sumun 위젯')?.visible === true, 10000, '위젯 보임');
    for (const p of ['/a', '/b']) assert.equal((await curl(['-x', x(port), `http://127.0.0.1:${d.port}${p}`])).code, '200');
    // [WID-6] 줄 개수만이 아니라 줄마다 결과 칸(200)이 그려진 뒤 저장한다 — 둘째 줄이 그리는 중인 글자를 rows0로 잡으면 "줄 그대로"가 흔들린다
    await waitFor(async () => { const r = await rows(m); return r.length === 2 && r.every((t) => String(t).includes(' 200')); }, 5000, '첫 번째 줄 2(결과 칸 200까지)');
    assert.equal(await m.ev('window.__TAURI_INTERNALS__.invoke("set_paused", { paused: true })'), true, '기록 멈춤');
    await m.ev('window.__wp11 = 1');
    const rows0 = await rows(m);
    await hideMain(first.pid);
    const w = await watch(8000);
    const MARK = `--x=<img src=x onerror=alert(1)>${'A'.repeat(2048)}`;
    const second = await start(exe, [`--port=${port}`, MARK]);
    const ex = await within(second.exited, 5000);
    assert.ok(ex, '두 번째가 5초 안에 끝남');
    assert.equal(ex.code, 0, `두 번째 종료 코드 0: ${JSON.stringify(ex)}`);
    const seen = await watchedPids(w);
    assert.ok(seen.includes(first.pid), `긍정 전제: 감시기가 첫 번째 창을 잡음(${seen.length}개 PID)`);
    assert.equal(seen.includes(second.pid), false, '두 번째 PID의 최상위 창 0(WP12)');
    const left = existsSync(second.dir) ? readdirSync(second.dir) : [];
    assert.deepEqual(left, [], '두 번째의 웹뷰 폴더는 비어 있음(웹뷰를 띄우지 않음)');
    assert.equal(second.stderr().includes('onerror') || second.stderr().includes('AAAA'), false, `두 번째 stderr에 인자 글자 없음: ${JSON.stringify(second.stderr().slice(0, 200))}`);
    // 첫 번째: main만 보임(WR5), 같은 문서·멈춤·줄 그대로(WP11)
    await waitFor(async () => mainVisible(first.pid), 3000, '첫 번째 main 보임');
    assert.equal(await m.ev('window.__TAURI_INTERNALS__.invoke("paused")'), true, '멈춤 그대로');
    assert.deepEqual(await rows(m), rows0, '줄 그대로');
    assert.equal(await m.ev('window.__wp11'), 1, '같은 문서(다시 읽지 않음)');
    assert.ok((await first.pages()).some((p) => p.id === m.id), 'main page 대상 id 그대로');
    assert.equal(byTitle(wins(first.pid), 'sumun 위젯')?.visible, true, '위젯 보임 그대로');
    assert.equal(trays(first.pid), 1, '트레이 창 1');
    // WP5: 첫 번째가 듣는 주소 = 프록시 두 주소뿐(새 통로 포트 없음)
    assert.deepEqual(listensOf(first.pid), [`127.0.0.1:${port}`, `[::1]:${port}`].sort(), '첫 번째가 듣는 주소');
    // WQ6: 재개 뒤 세 주소로 중계·기록
    assert.equal(await m.ev('window.__TAURI_INTERNALS__.invoke("set_paused", { paused: false })'), false);
    for (const via of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) assert.equal((await curl(['-x', `http://${via}`, `http://127.0.0.1:${d.port}/via-${via.length}`])).code, '200', `-x ${via}`);
    await waitFor(async () => (await rows(m)).length === 5, 5000, '첫 번째 줄 +3');
  } finally {
    try { d.close(); } finally { await killAll(); }
  }
});

test('WP7·WP8·WQ7: 다른 포트는 둘 다 켜짐, 잘못된 포트 인자는 자기 이유 창(첫 번째에 신호 없음), 같은 포트는 첫 번째 main을 보임', async () => {
  const exe = build();
  const p1 = await freePort();
  let p2 = await freePort();
  while (p2 === p1) p2 = await freePort();
  try {
    const first = await start(exe, [`--port=${p1}`]);
    const m1 = await first.main();
    await waitFor(async () => String((await state(m1)) ?? '').startsWith('켜짐'), 20000, '첫 번째 켜짐');
    await hideMain(first.pid);
    const other = await start(exe, [`--port=${p2}`]);
    await waitFor(async () => { const o = owners(p2); return o.v4 === other.pid && o.v6 === other.pid; }, 10000, '다른 포트 두 번째가 P2 주인');
    await sleep(2000);
    assert.equal(alive(other.pid) && alive(first.pid), true, '둘 다 살아 있음');
    assert.equal(mainVisible(first.pid), false, '다른 포트 실행은 첫 번째 main을 보이지 않음');
    for (const bad of ['--port=0', '--port=abc']) {
      const b = await start(exe, [bad]);
      const mb = await b.main();
      await waitFor(async () => String((await state(mb)) ?? '').includes('꺼짐(포트 값이 잘못됨)'), 10000, `${bad} → 자기 이유`);
      assert.equal(alive(b.pid), true, `${bad} 프로세스는 남음`);
      assert.equal(mainVisible(first.pid), false, `${bad}: 첫 번째 main 숨김 그대로`);
      await b.kill();
      all.delete(b);
    }
    // 긍정 전제: 같은 포트 두 번째 → 첫 번째 main 보임
    const same = await start(exe, [`--port=${p1}`]);
    assert.ok(await within(same.exited, 5000), '같은 포트 두 번째는 끝남');
    await waitFor(async () => mainVisible(first.pid), 3000, '첫 번째 main 보임');
  } finally {
    await killAll();
  }
});

test('WP9: 같은 포트로 셋을 거의 동시에(0ms·300ms 간격) 켜도 15초 뒤 sumun은 정확히 하나·트레이 하나', async () => {
  const exe = build();
  for (const gap of [0, 300]) {
    const port = await freePort();
    try {
      const apps = [];
      for (let i = 0; i < 3; i++) { apps.push(await start(exe, [`--port=${port}`])); if (gap) await sleep(gap); }
      await sleep(15000);
      const live = apps.filter((a) => alive(a.pid));
      assert.equal(live.length, 1, `간격 ${gap}ms: 살아 있는 sumun ${live.length}개`);
      const o = owners(port);
      assert.ok(o.v4 === live[0].pid && o.v6 === live[0].pid, `간격 ${gap}ms: 남은 하나가 두 주소 주인 ${JSON.stringify(o)}`);
      assert.equal(trays(live[0].pid), 1, `간격 ${gap}ms: 트레이 창 1(긍정 전제 — 창 읽기가 동작)`);
    } finally {
      await killAll();
    }
  }
});

test('WP10: 첫 번째가 멈춰 있어도 두 번째는 5초 안에 끝나고, 풀리면 첫 번째가 정상', async () => {
  const exe = build();
  const port = await freePort();
  let s = null;
  try {
    const first = await start(exe, [`--port=${port}`]);
    const m = await first.main();
    await waitFor(async () => String((await state(m)) ?? '').startsWith('켜짐'), 20000, '첫 번째 켜짐');
    await hideMain(first.pid);
    s = await hold('suspend', 'none', first.pid);
    assert.match(s.first, /^held True 0$/, `긍정 전제: 첫 번째를 멈춤(${s.first})`);
    // 멈춘 첫 번째는 연결을 받지 않는다(긍정 전제 — 실제로 멈춤): 듣기는 커널이 받으므로 대신 main 보임 변화 없음을 본다
    const second = await start(exe, [`--port=${port}`]);
    const ex = await within(second.exited, 5000);
    assert.ok(ex, '첫 번째가 멈춰 있어도 두 번째는 5초 안에 끝남(쌓이지 않음)');
    await sleep(1000);
    assert.equal(mainVisible(first.pid), false, '긍정 전제: 멈춘 동안 첫 번째는 main을 보이지 못함');
    await s.release();
    s = null;
    await waitFor(async () => mainVisible(first.pid), 5000, '풀린 뒤 첫 번째 main 보임(쌓인 신호 처리)');
    assert.equal(await connectResult('127.0.0.1', port), 'connected', '풀린 뒤 포트 그대로');
    assert.ok(String((await state(m)) ?? '').startsWith('켜짐'), '풀린 뒤 켜짐');
  } finally {
    if (s) await s.release();
    await killAll();
  }
});
