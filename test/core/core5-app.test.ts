// [CORE-5] 실제 앱(이번 빌드 sumun.exe)을 WebDriver로 켜고 창의 "기록 멈춤" 버튼을 누른다(Q4 (나) — 기록만 멈추고 중계·포트는 그대로).
// 사례: docs/ai/core5-cases.md V1·V2·V4, 결정 N7·N8. 새 창 명령은 set_paused·paused 둘뿐(V1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { build, launchApp, freePort, waitFor, curl, connectResult, rawServer, ok, sleep, ROOT } from './_app.mjs';

const BTN = 'button[data-action="pause"]';

// V1: 창이 부를 수 있는 명령의 집합이 정확히 정한 것뿐(core:default 같은 넓은 묶음 없음)
// [APP-1] flow_detail(상세 — app-cases.md X1)을 더함(2026-11-16 사용자 "테스트 수정 허용"). 정확히 같음은 그대로
// [NET-4b] collector_state(수집기 상태 — net4b-cases D-B1, main만)를 더함(2026-12-01 사용자 "테스트 수정 허용"). 정확히 같음은 그대로
test('V1: capability permissions와 build.rs 명령 목록이 정확히 proxy_state·flows_since·set_paused·paused·flow_detail·collector_state·conns_since', () => {
  const cap = JSON.parse(fs.readFileSync(path.join(ROOT, 'capabilities', 'default.json'), 'utf8'));
  assert.deepEqual([...cap.permissions].sort(), ['allow-collector-state', 'allow-conns-since', 'allow-flow-detail', 'allow-flows-since', 'allow-paused', 'allow-proxy-state', 'allow-set-paused']);
  assert.deepEqual(cap.windows, ['main']);
  const src = fs.readFileSync(path.join(ROOT, 'build.rs'), 'utf8');
  const m = src.match(/\.commands\(&\[([^\]]*)\]\)/);
  assert.ok(m, 'build.rs에 명령 목록이 있음');
  const cmds = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort();
  assert.deepEqual(cmds, ['collector_state', 'conns_since', 'flow_detail', 'flows_since', 'paused', 'proxy_state', 'set_paused']);
  const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
  assert.equal(conf.app.withGlobalTauri, false, 'withGlobalTauri 꺼짐 그대로');
  assert.match(conf.app.security.csp, /script-src 'self';/, 'CSP 그대로');
});

test('V2·V4: 멈춤 버튼 — 상태 글자에 기록 멈춤, 중계 200·줄 그대로·두 주소 연결·남의 [::1]:P 실패, 잘못된 인자 거절, 다시 누르면 기록 재개', async () => {
  const exe = build();
  const dest = await rawServer('127.0.0.1', await freePort(), () => ok('dest-ok'));
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  const invoke = (tries) => app.asyncScript(`
    const done = arguments[arguments.length - 1];
    const I = window.__TAURI_INTERNALS__;
    const tries = ${JSON.stringify(tries)};
    Promise.all(tries.map(([c, a]) => I.invoke(c, a).then((v) => ['ok', c, JSON.stringify(v)], (e) => ['err', c, String(e)]))).then(done);
  `);
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '[data-proxy-state] 켜짐');
    assert.equal(await app.script(`return !!document.querySelector('${BTN}');`), true, '창에 기록 멈춤 버튼이 있음');
    const label0 = await app.script(`return document.querySelector('${BTN}').textContent;`);

    // 긍정 전제: 멈추기 전에는 줄이 늘어남
    const n0 = (await app.rows()).length;
    assert.equal((await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.port}/before`])).code, '200');
    await waitFor(async () => (await app.rows()).length > n0, 5000, '멈추기 전 줄이 늘어남');

    await app.click(BTN);
    const t0 = Date.now();
    await waitFor(async () => (await app.state())?.includes('기록 멈춤'), 1000, '1초 안에 상태 글자에 기록 멈춤');
    assert.ok(Date.now() - t0 <= 1500);
    assert.ok((await app.state()).includes('켜짐'), '멈춰도 켜짐(중계는 계속)');
    assert.notEqual(await app.script(`return document.querySelector('${BTN}').textContent;`), label0, '버튼 글자가 바뀜');
    const [[ps, , pv]] = await invoke([['paused', {}]]);
    assert.deepEqual([ps, pv], ['ok', 'true'], '코어 상태 = 멈춤');

    // 멈춘 동안: 중계는 계속, 줄은 그대로, 포트는 둘 다 열림(V4·C12)
    const n1 = (await app.rows()).length;
    const r = await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.port}/during`]);
    assert.equal(r.code, '200', '멈춘 동안에도 중계');
    assert.ok(dest.requests.some((q) => q.includes('/during')), '목적지가 /during을 받음');
    await sleep(1000);
    assert.equal((await app.rows()).length, n1, '멈춘 동안 줄 수 그대로');
    assert.equal(await connectResult('127.0.0.1', port), 'connected', '127.0.0.1:P 열림');
    assert.equal(await connectResult('::1', port), 'connected', '[::1]:P 열림');
    const other = await new Promise((res) => {
      const s = net.createServer();
      s.once('error', (e) => res(e.code));
      s.listen({ host: '::1', port, exclusive: true }, () => s.close(() => res('listening')));
    });
    assert.equal(other, 'EADDRINUSE', '남이 [::1]:P를 열지 못함');

    // V2: 잘못된 인자는 거절, 상태 그대로, 다음 조회 성공
    const bad = await invoke([
      ['set_paused', { paused: 'false' }],
      ['set_paused', { paused: 1 }],
      ['set_paused', { paused: null }],
      ['set_paused', {}],
      ['set_paused', { paused: [false] }],
    ]);
    assert.deepEqual(bad.map(([s]) => s), ['err', 'err', 'err', 'err', 'err'], `잘못된 인자 거절: ${JSON.stringify(bad)}`);
    const after = await invoke([['paused', {}], ['flows_since', { after: 0 }], ['plugin:event|emit', { event: 'x', payload: null }], ['plugin:window|close', { label: 'main' }], ['no_such_command', {}]]);
    assert.deepEqual(after.map(([s]) => s), ['ok', 'ok', 'err', 'err', 'err'], `조회 성공·목록 밖 거부: ${JSON.stringify(after)}`);
    assert.equal(after[0][2], 'true', '잘못된 인자 뒤에도 멈춤 그대로');
    assert.ok((await app.state()).includes('켜짐'), '잘못된 인자 뒤에도 켜짐');

    // 같은 상태를 두 번 보내도 결과가 같음(N8 (가))
    const twice = await invoke([['set_paused', { paused: true }], ['set_paused', { paused: true }]]);
    assert.deepEqual(twice.map(([s]) => s), ['ok', 'ok']);
    const [[, , still]] = await invoke([['paused', {}]]);
    assert.equal(still, 'true', '두 번 멈춰도 멈춤');

    // 다시 누르면 재개: 꼬리 글자가 사라지고 새 줄이 보임, 멈추기 전 줄은 남음
    await app.click(BTN);
    await waitFor(async () => !(await app.state())?.includes('기록 멈춤'), 1000, '1초 안에 기록 멈춤 글자가 사라짐');
    assert.ok((await app.state()).includes('켜짐'));
    assert.equal(await app.script(`return document.querySelector('${BTN}').textContent;`), label0, '버튼 글자가 처음대로');
    assert.equal((await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dest.port}/resumed`])).code, '200');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('/resumed')), 5000, '재개 뒤 새 줄');
    const rows = await app.rows();
    assert.ok(rows.some((t) => t.includes('/before')), '멈추기 전 줄은 남음');
    assert.ok(!rows.some((t) => t.includes('/during')), '멈춘 동안의 요청 줄은 없음');
  } finally {
    // [INFRA-18] app.close가 실패해도 서버는 닫는다
    try { await app.close(); } finally { await dest.close(); }
  }
});
