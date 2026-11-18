// [WID-2b] 회귀(구현 전에도 통과해야 정상 — O9·O15): 한 번만 실행을 넣어도 이름 선점·강제 종료 뒤·가짜 프록시에서 시작이 지금처럼 동작한다.
// 사례: docs/ai/wid2b-cases.md WP3·WP14·WQ5(이름을 남이 먼저 잡아도 빈 포트면 켜짐 — 이름으로 시작을 거부하지 않음),
//   WP4·WP15(포트를 남이 쥐고 이름까지 잡아도 "다른 프로그램이 쓰고 있음"을 보이고 남음). 이름 형식은 wid2b_single.rs가 고정한다.
// 실제 마우스·키 입력은 보내지 않는다. 도우미는 test/wid/_single.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { build, freePort, waitFor, curl, sleep, connectResult } from '../core/_app.mjs';
import { wins, byTitle, alive } from './_win.mjs';
import { x, NAME, IN_USE, hold, watch, watchedPids, owners, listensOf, start, killAll, all, state, rows, mainVisible, trays, hideMain, within, dest } from './_single.mjs';

test('WP3·WP14·WQ5: 이름을 남이 먼저 잡아도(뮤텍스·이벤트) 빈 포트면 켜짐, 강제 종료 직후 다시 켜도 켜짐', async () => {
  const exe = build();
  const port = await freePort();
  const holders = [];
  try {
    for (const kind of ['mutex', 'event']) {
      const h = await hold(kind, NAME(port));
      holders.push(h);
      assert.match(h.first, /^held True /, `긍정 전제: ${kind} 선점(${h.first})`);
      const a = await start(exe, [`--port=${port}`]);
      await waitFor(async () => { const o = owners(port); return o.v4 === a.pid && o.v6 === a.pid; }, 10000, `${kind} 선점 중에도 두 주소 주인 = 켠 sumun`);
      const m = await a.main();
      await waitFor(async () => String((await state(m)) ?? '').startsWith('켜짐'), 10000, `${kind} 선점 중 켜짐`);
      await waitFor(async () => trays(a.pid) === 1, 10000, '트레이 창 1');
      await a.kill();
      all.delete(a);
      // 다음 종류로 같은 이름을 잡기 전에 놓는다(뮤텍스를 쥔 채 같은 이름의 이벤트는 만들어지지 않음 — err 6)
      await h.release();
      holders.pop();
    }
    // 강제 종료 직후(0ms) 같은 포트 — 남는 표시가 없어 켜짐(WP14·WQ5)
    const b = await start(exe, [`--port=${port}`]);
    await waitFor(async () => { const o = owners(port); return o.v4 === b.pid && o.v6 === b.pid; }, 10000, '첫 실행 주인');
    spawnSync('taskkill.exe', ['/PID', String(b.pid), '/T', '/F'], { stdio: 'ignore' });
    const c = await start(exe, [`--port=${port}`]);
    await waitFor(async () => { const o = owners(port); return o.v4 === c.pid && o.v6 === c.pid; }, 10000, '강제 종료 직후 다시 켠 sumun이 두 주소 주인');
    const mc = await c.main();
    await waitFor(async () => String((await state(mc)) ?? '').startsWith('켜짐'), 10000, '다시 켜도 켜짐');
  } finally {
    for (const h of holders) await h.release();
    await killAll();
  }
});

test('WP4·WP15: 포트를 남(가짜 프록시)이 쥐고 이름까지 잡아도 sumun은 "다른 프로그램이 쓰고 있음"을 보이고 남음', async () => {
  const exe = build();
  const port = await freePort();
  const servers = [];
  const listen = (host) => new Promise((r, j) => { const s = net.createServer((k) => k.destroy()); s.once('error', j); s.listen(port, host, () => { servers.push(s); r(); }); });
  let h = null;
  try {
    await listen('127.0.0.1');
    await listen('::1');
    h = await hold('event', NAME(port));
    assert.match(h.first, /^held True /, '긍정 전제: 이름 선점');
    const o = owners(port);
    assert.ok(o.v4 === process.pid && o.v6 === process.pid, `긍정 전제: 두 주소 주인 = node(${JSON.stringify(o)})`);
    const a = await start(exe, [`--port=${port}`]);
    const m = await a.main();
    await waitFor(async () => String((await state(m)) ?? '').includes(IN_USE(port)), 10000, '두 주소를 남이 쥠 → 이유');
    await sleep(5000);
    assert.equal(alive(a.pid), true, '5초 뒤에도 살아 있음(조용히 끝나지 않음)');
    await a.kill();
    all.delete(a);
    // 127.0.0.1만 남이 쥠 → 이유, sumun은 [::1]을 놓음
    await new Promise((r) => servers.pop().close(r));
    const b = await start(exe, [`--port=${port}`]);
    const mb = await b.main();
    await waitFor(async () => String((await state(mb)) ?? '').includes(IN_USE(port)), 10000, '127.0.0.1만 남이 쥠 → 이유');
    assert.equal(await connectResult('::1', port), 'ECONNREFUSED', '[::1]:P 놓음');
    assert.equal(alive(b.pid), true);
  } finally {
    if (h) await h.release();
    for (const s of servers) s.close();
    await killAll();
  }
});

