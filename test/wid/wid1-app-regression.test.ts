// [WID-1] 회귀(구현 전에도 통과해야 정상 — red 대상 아님): 새 창·CSP가 막는 요청·같은 출처 이동·창 기능·IPC·프록시 기록·CDP 이동.
// 사례: wid-cases WD4(새 창·팝업 0), WD5(CSP가 막는 요청 0), WD7(바깥 출처로 창이 바뀌지 않음), WE2(같은 출처 이동·버튼·필터), WE3(프록시를 거치는 요청은 기록), WE4(IPC·앱 자산).
// WD2(연결만 열림)는 결정 WJ1 (가)대로 assertion 없이 진단으로만 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { build, curl, sleep, waitFor } from '../core/_app.mjs';
import { launch, counter, runNav, mainRows } from './_nav.mjs';

test('WD4·WD5·WD2: 새 창 셋과 CSP가 막는 요청은 목적지 머리 0, page 대상 수 그대로(연결만 열림은 기록)', async (t) => {
  const exe = build();
  const c = await counter();
  await fetch(`http://127.0.0.1:${c.port}/premise`).then((x) => x.text());
  assert.equal(c.heads.length, 1, '긍정 전제: node fetch → 머리 1');
  const app = await launch(exe);
  try {
    const m = app.main;
    const D = c.port;
    const u = (p) => `http://127.0.0.1:${D}${p}`;
    const pages0 = (await app.pages()).length;
    const blocked = {
      'window.open': `window.open('${u('/w-open')}')`,
      'a target=_blank': `const a = document.createElement('a'); a.href = '${u('/w-blank')}'; a.target = '_blank'; document.body.append(a); a.click()`,
      'form target=_blank': `const f = document.createElement('form'); f.target = '_blank'; f.action = '${u('/w-form-blank')}'; document.body.append(f); f.submit()`,
      sendBeacon: `navigator.sendBeacon('${u('/c-beacon')}', 'record-text')`,
      fetch: `fetch('${u('/c-fetch')}', { mode: 'no-cors' }).catch(() => {})`,
      XHR: `try { const x = new XMLHttpRequest(); x.open('GET', '${u('/c-xhr')}'); x.send() } catch (e) {}`,
      EventSource: `try { new EventSource('${u('/c-sse')}') } catch (e) {}`,
      WebSocket: `try { new WebSocket('ws://127.0.0.1:${D}/c-ws') } catch (e) {}`,
      img: `const i = new Image(); i.src = '${u('/c-img')}'`,
      stylesheet: `const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '${u('/c-css')}'; document.head.append(l)`,
      prefetch: `const l = document.createElement('link'); l.rel = 'prefetch'; l.href = '${u('/c-prefetch')}'; document.head.append(l)`,
      audio: `const a = document.createElement('audio'); a.src = '${u('/c-audio')}'; document.body.append(a)`,
      object: `const o = document.createElement('object'); o.data = '${u('/c-object')}'; document.body.append(o)`,
      'CSS url': `document.body.style.backgroundImage = 'url(${u('/c-bg')})'`,
      Worker: `try { new Worker('${u('/c-worker.js')}') } catch (e) {}`,
    };
    const leaks = [];
    for (const [k, js] of Object.entries(blocked)) {
      const h0 = c.heads.length;
      const origin = await runNav(m, js);
      if (c.heads.length - h0) leaks.push(`${k}: 머리 ${c.heads.length - h0}`);
      if (origin !== 'http://tauri.localhost') leaks.push(`${k}: 창 ${origin}`);
    }
    assert.deepEqual(leaks, []);
    assert.equal((await app.pages()).length, pages0, 'page 대상 수 그대로');
    // WD2: 연결만 열리는 것(결정 WJ1 (가) — 기록만)
    for (const [k, js] of Object.entries({
      preconnect: `const l = document.createElement('link'); l.rel = 'preconnect'; l.href = '${u('')}'; document.head.append(l)`,
      iframe: `const f = document.createElement('iframe'); f.src = '${u('/c-iframe')}'; document.body.append(f)`,
    })) {
      const c0 = c.conns();
      const h0 = c.heads.length;
      await runNav(m, js);
      t.diagnostic(`WD2 ${k}: 연결 ${c.conns() - c0} · 머리 ${c.heads.length - h0}`);
    }
  } finally {
    try { await app.close(); } finally { await c.close(); }
  }
});

test('WE2·WE3·WE4·WD7: 같은 출처 이동·버튼·필터, IPC·앱 자산, 프록시를 거친 요청 기록은 그대로, CDP 바깥 이동 뒤 창 출처 그대로', async () => {
  const exe = build();
  const seen = [];
  const dev = http.createServer((req, res) => { seen.push(req.url); res.end(`dev:${req.url}`); });
  await new Promise((r) => dev.listen(0, '127.0.0.1', r));
  const devPort = dev.address().port;
  const c = await counter();
  const app = await launch(exe);
  try {
    const m = app.main;
    const x = `http://127.0.0.1:${app.port}`;
    // WE4: IPC 명령과 앱 자산(스타일시트 규칙이 읽힘)
    assert.match(String(await m.ev(`window.__TAURI_INTERNALS__.invoke('proxy_state').then((v) => 'ok:' + v, (e) => 'err:' + e)`)), /^ok:켜짐/);
    assert.ok(Number(await m.ev('[...document.styleSheets].reduce((n, s) => n + s.cssRules.length, 0)')) > 0, '앱 스타일시트 규칙');
    // WE3: 프록시를 거치는 요청(개발 서버 127.0.0.1·localhost)은 그대로 기록
    for (const host of ['127.0.0.1', 'localhost']) {
      const r = await curl(['-x', x, `http://${host}:${devPort}/we3-${host}`]);
      assert.equal(r.code, '200', `curl -x → ${host}`);
    }
    await waitFor(async () => { const rows = await mainRows(m); return rows.some((t) => t.includes('/we3-127.0.0.1')) && rows.some((t) => t.includes('/we3-localhost')); }, 5000, 'WE3 두 줄');
    assert.deepEqual(seen, ['/we3-127.0.0.1', '/we3-localhost']);
    // WE2: 버튼(멈춤·재개)과 호스트 필터
    const state = () => m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""');
    assert.equal(await m.ev(`(() => { const b = document.querySelector('button[data-action="pause"]'); if (!b) return false; b.click(); return true; })()`), true);
    await waitFor(async () => String(await state()).includes('기록 멈춤'), 3000, '기록 멈춤');
    assert.equal(await m.ev(`(() => { document.querySelector('button[data-action="pause"]').click(); return true; })()`), true);
    await waitFor(async () => !String(await state()).includes('기록 멈춤'), 3000, '재개');
    assert.equal(await m.ev(`(() => { const i = document.querySelector('input[data-filter="host"]'); const b = document.querySelector('button[data-action="filter"]'); if (!i || !b) return false; i.value = 'localhost'; i.dispatchEvent(new Event('input', { bubbles: true })); b.click(); return true; })()`), true);
    await waitFor(async () => { const r = await mainRows(m); return r.length > 0 && r.every((t) => t.includes('localhost')); }, 5000, '필터 localhost');
    // WE2: 같은 출처 이동(쿼리·조각·새로 읽기)
    await m.ev(`(() => { setTimeout(() => { location.href = 'http://tauri.localhost/index.html?we2=1' }, 0); return 'ok'; })()`);
    await waitFor(async () => (await m.ev('location.search')) === '?we2=1', 10000, '쿼리 이동');
    await m.ev(`location.hash = 'frag'; true`);
    assert.equal(await m.ev('location.hash'), '#frag');
    await m.ev(`(() => { window.__before_reload = 1; setTimeout(() => location.reload(), 0); return 'ok'; })()`);
    await waitFor(async () => (await m.ev('window.__before_reload ?? null')) === null && String(await state()).includes('켜짐'), 10000, '새로 읽기');
    // WD7: CDP Page.navigate로 바깥에 보내도 창 출처 그대로(바깥 페이지에서 명령을 부를 기회가 없음)
    await m.send('Page.navigate', { url: `http://127.0.0.1:${c.port}/cdp-navigate` });
    await sleep(1500);
    assert.equal(await m.ev('location.origin'), 'http://tauri.localhost');
    assert.match(String(await m.ev(`window.__TAURI_INTERNALS__.invoke('proxy_state').then((v) => 'ok:' + v, (e) => 'err:' + e)`)), /^ok:/, '긍정 전제: 자기 화면에서는 명령 됨');
  } finally {
    try { await app.close(); } finally { await c.close(); dev.closeAllConnections(); dev.close(); }
  }
});
