// [WID-3] 위젯 창 틀 — 실제 앱을 직접 켜고(원격 디버깅·임시 웹뷰 폴더) CDP 대상 id로 main·위젯을 구별하고, user32로 창 상태를 읽는다 — 새 동작
// 사례: wid3-cases WK1·WK2·WK3·WK4·WK5·WK6·WK7·WK10·WK11, wid-cases WD3·WD6·WD24·WD25, 결정 WJ3 (나)·WJ9 (가)·WJ10 (나)·WJ12 (나)·WN2·WN3·WN4·WN6 (가).
// 창은 시작 직후의 page 대상 id로 고정한다(제목·URL은 문서를 따라 바뀐다 — WK7). 명령 거부는 오류 글자의 "not allowed"로 판정한다.
// 실제 마우스·키 입력은 보내지 않는다(실제 클릭은 실측 E594에서).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build, freePort, waitFor, sleep, connectResult } from '../core/_app.mjs';
import { attach, counter } from './_nav.mjs';
import { wins, byTitle, pidOfPort, alive, EX } from './_win.mjs';

const x = (port) => `http://127.0.0.1:${port}`;

async function launch(exe) {
  const port = await freePort();
  let D = await freePort();
  while (D === port) D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid3-'));
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir };
  const child = spawn(exe, [`--port=${port}`], { env, stdio: 'ignore' });
  const kill = (force) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(force ? ['/F'] : [])], { stdio: 'ignore' });
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const attached = [];
  const app = {
    port, D, pages, pid: child.pid,
    async close() {
      for (const a of attached) a.close();
      kill(false);
      await sleep(3000);
      kill(true);
      await waitFor(async () => (await connectResult('127.0.0.1', D)) !== 'connected' && (await connectResult('127.0.0.1', port)) !== 'connected', 30000, `디버깅 포트 ${D}·프록시 포트 ${port} 닫힘`);
      await sleep(1000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    },
    // 대상 id로 지금 주소를 본다
    urlOf: async (id) => (await pages()).find((p) => p.id === id)?.url ?? null,
  };
  try {
    const both = await waitFor(async () => {
      const p = await pages();
      const w = p.find((t) => t.url.startsWith('http://tauri.localhost/widget.html'));
      const m = p.find((t) => t.url.startsWith('http://tauri.localhost/') && t !== w);
      return w && m ? { m, w } : null;
    }, 30000, 'main·위젯 page 대상 2개');
    app.mainId = both.m.id;
    app.widgetId = both.w.id;
    app.main = await attach(both.m);
    app.widget = await attach(both.w);
    attached.push(app.main, app.widget);
    await waitFor(async () => String((await app.main.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')) ?? '').includes('켜짐'), 20000, 'main 켜짐');
    // 이번에 켠 앱의 프로세스(taskkill 대상 child.pid와 같아야 한다)
    app.pid = pidOfPort(port) ?? child.pid;
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
}

const invoke = (w, cmd, args = {}) => w.ev(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => 'ok:' + JSON.stringify(v), (e) => 'err:' + String(e))`);
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('WID-3 창: 위젯은 늘 위·앞 창 안 됨·캡처 숨기지 않음, 작업 영역 안 고정 크기, main 상태 글자를 가리지 않음, 원격 디버깅 경고가 보임', async () => {
  const exe = build();
  const app = await launch(exe);
  try {
    const info = await waitFor(async () => { const i = wins(app.pid); return byTitle(i, 'sumun 위젯')?.visible && byTitle(i, 'sumun')?.visible ? i : null; }, 10000, '위젯·main 창이 보임');
    const w = byTitle(info, 'sumun 위젯');
    const m = byTitle(info, 'sumun');
    // WK3·WD24·WJ10: 늘 위, 앞 창이 되지 않음. WD25: 클릭 투과 없음. WJ3 (나): 캡처 숨기지 않음
    assert.equal(Boolean(w.ex & EX.TOPMOST), true, '위젯 늘 위(WS_EX_TOPMOST)');
    assert.equal(Boolean(w.ex & EX.NOACTIVATE), true, '위젯 앞 창 안 됨(WS_EX_NOACTIVATE)');
    assert.equal(Boolean(w.ex & EX.TRANSPARENT), false, '위젯 클릭 투과 없음');
    assert.equal(w.aff, 0, '위젯 캡처 친화도 0(숨기지 않음)');
    assert.equal(Boolean(m.ex & EX.NOACTIVATE), false, '긍정 전제: main은 보통 창(같은 읽기로 스타일 차이를 봄)');
    assert.notEqual(info.fg, w.hwnd, '앞 창이 위젯이 아님');
    // WK10·WN3: 작업 영역 안, 고정 크기(논리 320×200 이상의 0.9배)
    const dpr = Number(await app.widget.ev('devicePixelRatio'));
    assert.ok(dpr > 0, `긍정 전제: 위젯 배율 ${dpr}`);
    assert.ok(w.x >= w.wa.x && w.y >= w.wa.y && w.x + w.w <= w.wa.x + w.wa.w && w.y + w.h <= w.wa.y + w.wa.h, `위젯 사각형이 작업 영역 안: ${JSON.stringify({ w: [w.x, w.y, w.w, w.h], wa: w.wa })}`);
    assert.ok(w.w >= 0.9 * 320 * dpr && w.h >= 0.9 * 200 * dpr, `위젯 크기 ${w.w}×${w.h}(배율 ${dpr})`);
    // WK11: main 상태 글자의 화면 사각형과 겹치지 않음
    const r = await app.main.ev('(() => { const e = document.querySelector("[data-proxy-state]"); const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, d: devicePixelRatio }; })()');
    const state = { x: m.cx + r.x * r.d, y: m.cy + r.y * r.d, w: r.w * r.d, h: r.h * r.d };
    assert.ok(state.w > 0 && state.h > 0, `긍정 전제: main 상태 글자 크기 ${JSON.stringify(state)}`);
    assert.equal(overlap({ x: w.x, y: w.y, w: w.w, h: w.h }, state), false, `위젯이 main 상태 글자를 가리지 않음: 위젯 ${JSON.stringify([w.x, w.y, w.w, w.h])}, 상태 ${JSON.stringify(state)}`);
    // WK6·WJ9·WN6: 원격 디버깅으로 켰으므로 위젯에 고정 경고가 보임(잘리지·가려지지 않음)
    const warn = await waitFor(async () => {
      const v = await app.widget.ev(`(() => {
        const e = document.querySelector('[data-widget-warning]');
        if (!e || !e.textContent.trim()) return null;
        const b = e.getBoundingClientRect(); const s = getComputedStyle(e);
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return { text: e.textContent, w: b.width, h: b.height, inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight,
          shown: s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) >= 0.9, font: parseFloat(s.fontSize),
          top: !!hit && (hit === e || e.contains(hit)), clipped: e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight };
      })()`);
      return v && typeof v === 'object' ? v : null;
    }, 5000, '위젯 [data-widget-warning] 글자');
    assert.ok(warn.text.includes('원격 디버깅'), `경고 글자: ${warn.text}`);
    assert.equal(/[0-9]/.test(warn.text), false, `경고에 포트 번호 등 숫자 없음: ${warn.text}`);
    assert.deepEqual({ size: warn.w > 0 && warn.h > 0, inside: warn.inside, shown: warn.shown, font: warn.font >= 11, top: warn.top, clipped: warn.clipped }, { size: true, inside: true, shown: true, font: true, top: true, clipped: false }, `경고가 보임: ${JSON.stringify(warn)}`);
    assert.match(String(await app.main.ev('document.querySelector("[data-proxy-state]").textContent')), /원격 디버깅/, 'main 경고 그대로');
  } finally {
    await app.close();
  }
});

test('WID-3 권한·이동: 위젯은 명령 넷만(상세·창·이벤트·트레이 명령 거부, main을 숨기지 못함), widget.html에만 머물고 바깥 이동 요청 머리 0', async () => {
  const exe = build();
  const c = await counter();
  const app = await launch(exe);
  try {
    const W = app.widget;
    // WK1·WJ12: 넷은 허용(긍정 전제 — 위젯에 capability가 실제로 걸림)
    for (const [cmd, args] of [['proxy_state', {}], ['flows_since', { after: 0 }], ['paused', {}]]) {
      assert.match(String(await invoke(W, cmd, args)), /^ok:/, `위젯 ${cmd} 허용`);
    }
    assert.match(String(await invoke(W, 'set_paused', { paused: true })), /^ok:true/, '위젯 set_paused 허용');
    assert.match(String(await invoke(app.main, 'paused')), /^ok:true/, '위젯 멈춤 → 코어 멈춤');
    assert.match(String(await invoke(W, 'set_paused', { paused: false })), /^ok:false/);
    assert.match(String(await invoke(W, 'flow_detail', { id: 1 })), /not allowed/, '위젯 flow_detail 거부');
    assert.doesNotMatch(String(await invoke(app.main, 'flow_detail', { id: 1 })), /not allowed/, '긍정 전제: main flow_detail 허용');
    // WK1·WK2·WD8·WD25: 창·웹뷰·이벤트·트레이·앱 명령 — label로 main을 겨눠도 거부
    const plugins = [
      ['plugin:window|hide', { label: 'main' }], ['plugin:window|close', { label: 'main' }], ['plugin:window|start_dragging', { label: 'main' }],
      ['plugin:window|set_position', { label: 'main', value: { Physical: { x: -5000, y: -5000 } } }], ['plugin:window|set_focus', { label: 'widget' }],
      ['plugin:window|set_always_on_top', { label: 'widget', value: false }], ['plugin:window|set_ignore_cursor_events', { label: 'widget', value: true }],
      ['plugin:window|get_all_windows', {}], ['plugin:window|internal_toggle_maximize', { label: 'widget' }],
      ['plugin:webview|create_webview_window', { options: { label: 'x', url: 'index.html' } }], ['plugin:event|listen', { event: 'x', target: { kind: 'Any' }, handler: 0 }],
      ['plugin:event|emit', { event: 'x' }], ['plugin:tray|set_tooltip', { rid: 0, tooltip: 'x' }], ['plugin:app|version', {}],
    ];
    const got = [];
    for (const [cmd, args] of plugins) got.push([cmd, /not allowed|not found/i.test(String(await invoke(W, cmd, args)))]);
    assert.deepEqual(got, plugins.map(([cmd]) => [cmd, true]), '위젯의 플러그인 명령 모두 거부');
    await sleep(500);
    assert.equal(byTitle(wins(app.pid), 'sumun')?.visible, true, 'main 보임 그대로(위젯이 숨기지 못함)');
    // WK7·WN4: 위젯 창은 widget.html에만(같은 대상 id). 같은 화면 안 이동은 됨(긍정 전제)
    for (const to of ['index.html', '/', 'index.html?from=widget']) {
      await W.ev(`setTimeout(() => { location.href = ${JSON.stringify(to)}; }, 0); 1`);
      await sleep(1200);
      assert.equal(new URL(await app.urlOf(app.widgetId)).pathname, '/widget.html', `위젯 → ${to} 뒤에도 /widget.html`);
    }
    await W.ev(`setTimeout(() => { location.href = 'widget.html?own=1'; }, 0); 1`);
    await waitFor(async () => String(await app.urlOf(app.widgetId)).endsWith('/widget.html?own=1'), 3000, '긍정 전제: 위젯 안 같은 화면 이동은 됨');
    // WD3: 위젯의 바깥 이동은 요청 머리 0(긍정 전제: node fetch는 셈)
    await fetch(`${x(c.port)}/premise`).then((r) => r.text()).catch(() => {});
    await waitFor(async () => c.heads.some((h) => h.startsWith('GET /premise')), 3000, '긍정 전제: 목적지가 요청 머리를 셈');
    await W.ev(`setTimeout(() => { location.href = '${x(c.port)}/nav-widget3?secret=1'; }, 0); 1`);
    await sleep(2000);
    assert.deepEqual(c.heads.filter((h) => h.includes('/nav-widget3')), [], `위젯 바깥 이동 요청 머리 0: ${JSON.stringify(c.heads)}`);
    assert.equal(new URL(await app.urlOf(app.widgetId)).pathname, '/widget.html', '위젯은 자기 화면에 남음');
  } finally {
    try { await c.close(); } finally { await app.close(); }
  }
});

test('WID-3 닫기: 위젯 닫기 = 숨김(같은 창·프록시 그대로), 이어 main도 닫으면 보이는 창 0이어도 트레이가 남음', async () => {
  const exe = build();
  const app = await launch(exe);
  try {
    await waitFor(async () => { const i = wins(app.pid); return byTitle(i, 'sumun 위젯')?.visible && byTitle(i, 'sumun')?.visible; }, 10000, '긍정 전제: 위젯·main 보임');
    assert.equal(await connectResult('127.0.0.1', app.port), 'connected', '긍정 전제: 프록시 포트 connected');
    wins(app.pid, 'sumun 위젯');
    await waitFor(async () => byTitle(wins(app.pid), 'sumun 위젯')?.visible === false, 5000, '위젯 창이 숨겨짐(창은 남음)');
    await sleep(1000);
    assert.equal(alive(app.pid), true, '프로세스 그대로');
    assert.equal(await connectResult('127.0.0.1', app.port), 'connected', '프록시 포트 그대로');
    assert.equal(String(await app.urlOf(app.widgetId)).includes('/widget.html'), true, '위젯 page 대상(같은 id) 그대로 — 다시 보이면 같은 창');
    assert.equal(byTitle(wins(app.pid), 'sumun')?.visible, true, 'main 보임 그대로');
    // WK5: main도 닫으면(숨김) 보이는 창은 없지만 트레이 아이콘 창이 남아 상태를 보이고 종료할 수 있다
    wins(app.pid, 'sumun');
    await waitFor(async () => byTitle(wins(app.pid), 'sumun')?.visible === false, 5000, 'main 숨겨짐');
    await sleep(1000);
    const info = wins(app.pid);
    assert.deepEqual(info.wins.filter((w) => w.visible && (w.title === 'sumun' || w.title === 'sumun 위젯')).map((w) => w.title), [], '보이는 sumun 창 0');
    assert.equal(info.wins.filter((w) => w.cls === 'tray_icon_app').length, 1, '트레이 아이콘 창 1개');
    assert.equal(await connectResult('127.0.0.1', app.port), 'connected', '프록시 포트 그대로(트레이에 상태가 보임)');
  } finally {
    await app.close();
  }
});
