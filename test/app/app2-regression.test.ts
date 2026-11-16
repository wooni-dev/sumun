// [APP-2] 회귀(구현 전에도 통과해야 정상, O9): 링크·열기 없음(X14·X13 "열기 0"), 클립보드 읽기 권한 없음(X13).
// 사례 docs/ai/app-cases.md X13·X14, 결정 Z6·Z18.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build, launchApp, freePort, waitFor, curl, ROOT } from '../core/_app.mjs';

test('X14·X13 정적: 화면에 링크·폼·창 열기·바깥 주소 없음, 권한에 clipboard·opener 없음, 클립보드 읽기 코드 없음', () => {
  const html = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'ui', 'main.js'), 'utf8');
  assert.equal(js.includes('textContent') && html.includes('<link rel="stylesheet" href="style.css">'), true, '긍정 전제: 화면 코드를 읽음');
  // index.html의 href는 스타일시트 하나뿐
  assert.deepEqual(html.match(/href=/g), ['href='], 'index.html의 href는 style.css 하나');
  for (const re of [/<a[\s>]/i, /<area/i, /<form/i, /<iframe/i, /window\.open/, /readText/, /\.innerHTML\s*=/, /outerHTML\s*=/, /insertAdjacentHTML/, /https?:\/\//, /\bhref\b/, /curl /]) {
    assert.equal(re.test(js) || (re.source !== '\\bhref\\b' && re.test(html)), false, `ui에 ${re} 없음`);
  }
  const cap = fs.readFileSync(path.join(ROOT, 'capabilities', 'default.json'), 'utf8');
  assert.equal(cap.includes('flow_detail'), true, '긍정 전제: 권한 파일을 읽음');
  for (const bad of ['clipboard', 'opener', 'shell']) assert.equal(cap.includes(bad), false, `권한에 ${bad} 없음`);
});

test('X14·X13 실제 앱: URL 줄 클릭·더블·가운데 클릭과 file:/// 이동 뒤에도 출처 그대로·창 열기 0, opener 명령 거절, 클립보드 읽기 안 됨', async () => {
  const exe = build();
  const port = await freePort();
  const app = await launchApp(exe, String(port));
  try {
    await waitFor(async () => (await app.state())?.includes('켜짐'), 10000, '켜짐');
    assert.equal((await curl(['-x', `http://127.0.0.1:${port}`, 'http://localhost:1/x14-link-mark'])).code, '502');
    await waitFor(async () => (await app.rows()).some((t) => t.includes('x14-link-mark')), 5000, '줄');
    await app.script('window.__opened = 0; const o = window.open; window.open = (...a) => { window.__opened++; return o.apply(window, a); }; return true;');
    await app.click('[data-flow]');
    await app.script(`const e = document.querySelector('[data-flow]');
      e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      e.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      e.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 1 }));
      return true;`);
    assert.equal(await app.script('return document.querySelectorAll("a[href], area[href], form[action]").length'), 0, '링크·폼 0');
    const [origin, opened] = await app.script('return [location.origin, window.__opened]');
    assert.deepEqual([origin, opened], ['http://tauri.localhost', 0], '클릭 뒤 출처 그대로·창 열기 0');

    await app.script("setTimeout(() => { location.href = 'file:///C:/'; }, 0); return true;");
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(await app.script('return location.origin'), 'http://tauri.localhost', 'file:/// 이동 막힘');

    const r = await app.asyncScript(`const done = arguments[arguments.length - 1];
      const I = window.__TAURI_INTERNALS__;
      const t = (p) => Promise.race([p.then(() => 'ok', () => 'err'), new Promise((res) => setTimeout(() => res('timeout'), 1500))]);
      Promise.all([t(I.invoke('plugin:opener|open_url', { url: 'file:///C:/' })), t(navigator.clipboard.readText())]).then(done);`);
    assert.equal(r[0], 'err', 'opener 명령 거절');
    assert.notEqual(r[1], 'ok', `클립보드 읽기 안 됨(${r[1]})`);
  } finally {
    await app.close();
  }
});
