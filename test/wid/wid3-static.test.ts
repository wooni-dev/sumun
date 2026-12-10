// [WID-3] 위젯 창 틀 정적 검사(wid3-cases WK1·WK2·WK3·WK6·WK9·WK12, 결정 WJ12·WN1·WN6 (가)) — 새 동작
// - 권한(capability): 파일은 main·widget 두 개, 창 이름은 글자 그대로(glob 없음), 위젯은 앱 명령 넷만(core: 묶음·창 명령 없음 — 창 명령은 label로 main까지 닿는다 [확인됨: wid3-cases ④]).
// - 창 만들기의 다른 길(WK8)은 구현 전에도 통과하는 회귀라 wid3-static-regression.test.ts에 둔다(O9·O15).
// - 위젯 창은 앞 창이 되지 않는다(focusable(false)), set_focus는 main을 여는 곳에만.
// - 위젯 화면에는 인라인 코드가 없고, ui/ 전체에 저장소·창 사이 통신 API가 없다.
// - 원격 디버깅 경고: main(proxy_state)과 위젯(widget-frame.js)이 같은 고정 문구(webview_env::WARNING)를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '');
const srcFiles = () => fs.globSync('src/**/*.rs', { cwd: ROOT }).map((f) => f.replaceAll('\\', '/'));
// 주석 줄은 보지 않는다
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
// [NET-4b] main에 allow-collector-state를 더함(net4b-cases D-B1 — widget은 그대로, 2026-12-01 사용자 "테스트 수정 허용")
const MAIN = ['allow-proxy-state', 'allow-flows-since', 'allow-set-paused', 'allow-paused', 'allow-flow-detail', 'allow-collector-state', 'allow-conns-since'];
const WIDGET = ['allow-proxy-state', 'allow-flows-since', 'allow-paused', 'allow-set-paused'];
const sorted = (a) => [...a].sort();

test('WK1·WK2: capability 파일은 main·widget 둘, 창 이름 글자 그대로, 위젯 권한은 정확히 넷(core: 없음), main 일곱(NET-6 conns_since 더함)', () => {
  const files = fs.globSync('capabilities/**/*', { cwd: ROOT, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.relative(path.join(ROOT, 'capabilities'), path.join(d.parentPath, d.name)).replaceAll('\\', '/'));
  assert.deepEqual(sorted(files), ['default.json', 'widget.json'], `capabilities 파일 목록: ${JSON.stringify(files)}`);
  const main = JSON.parse(read('capabilities/default.json'));
  const widget = JSON.parse(read('capabilities/widget.json') || '{}');
  assert.deepEqual(main.windows, ['main'], 'main capability 창 이름');
  assert.deepEqual(sorted(main.permissions), sorted(MAIN), 'main 권한 일곱(NET-6 conns_since 더함)');
  assert.deepEqual(widget.windows, ['widget'], '위젯 capability 창 이름(글자 그대로)');
  assert.deepEqual(sorted(widget.permissions ?? []), sorted(WIDGET), '위젯 권한 = 명령 넷');
  for (const [name, c] of [['default', main], ['widget', widget]]) {
    assert.equal('remote' in c, false, `${name}: remote 없음`);
    assert.equal('webviews' in c, false, `${name}: webviews 없음(창 이름으로만)`);
    assert.equal((c.windows ?? []).some((w) => /[*?[\]{}!]/.test(w)), false, `${name}: 창 이름에 glob 문자 없음`);
    assert.equal(JSON.stringify(c.permissions ?? []).includes('core:'), false, `${name}: core: 권한 없음`);
  }
});

// 위젯 창 빌더 식 하나(WebviewWindowBuilder::new(…"widget"… 부터 .build() 까지)
function widgetBuilder() {
  const s = code(read('src/app.rs'));
  const i = s.search(/WebviewWindowBuilder::new\s*\([^)]*"widget"/);
  if (i < 0) return '';
  const j = s.indexOf('.build()', i);
  return j < 0 ? '' : s.slice(i, j);
}

test('WK3·WD3: 위젯 창은 늘 위·앞 창 안 됨·작업 표시줄 없음·이동 처리기, set_focus는 main을 여는 곳에만', () => {
  const b = widgetBuilder();
  assert.ok(b.length > 0, 'src/app.rs에 위젯 창 빌더(label "widget")가 있음');
  for (const need of ['.focusable(false)', '.focused(false)', '.always_on_top(true)', '.skip_taskbar(true)', '.on_navigation(', 'widget.html', '"sumun 위젯"']) {
    assert.equal(b.includes(need), true, `위젯 빌더에 ${need}`);
  }
  assert.equal(/\.focused\(true\)|\.focusable\(true\)|transparent\(|content_protected\(true\)/.test(b), false, '앞 창 되기·투명·캡처 숨김 없음(WJ3 (나)·WD25)');
  // [WID-7] set_focus(권한 없으면 가짜 Alt)는 어디에도 쓰지 않는다 — 원래 "부름 ≥ 1이고 main 창에만"(WID 보고서 결정 5로 트레이도 보통 앞 창 요청)
  const calls = [];
  for (const f of srcFiles()) {
    const lines = code(read(f)).split('\n');
    lines.forEach((l) => { if (/\bset_focus\s*\(/.test(l) && !/fn\s+set_focus/.test(l)) calls.push(f); });
  }
  const sample = code('// w.set_focus();\nlet _ = w.set_focus();').split('\n').filter((l) => /\bset_focus\s*\(/.test(l));
  assert.equal(sample.length, 1, '긍정 전제: 주석 밖 set_focus 부름을 셈');
  assert.deepEqual(calls, [], 'set_focus 부름 0(가짜 Alt 길 없음)');
});

test('WK9: 위젯 화면(ui/widget.html)에 인라인 코드·바깥 주소 없음, 스크립트는 같은 출처 파일', () => {
  const h = read('ui/widget.html');
  assert.ok(h.includes('<title>sumun 위젯</title>'), '위젯 화면이 있고 제목이 "sumun 위젯"');
  assert.match(h, /<script\s+[^>]*src="widget-frame\.js"/, '긍정 전제: 같은 출처 스크립트 widget-frame.js');
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(h), false, '인라인 <script> 없음');
  assert.equal(/<style\b|\sstyle\s*=|\son[a-z]+\s*=|javascript:|https?:\/\//i.test(h), false, '인라인 style·on…=·javascript:·바깥 주소 없음');
});

test('WK12·WD10: ui/ 전체에 저장소·창 사이 통신 API 없음', () => {
  const API = /\b(?:localStorage|sessionStorage|indexedDB|BroadcastChannel|serviceWorker|SharedWorker|caches|postMessage|onstorage)\b|addEventListener\(\s*['"]storage['"]/g;
  assert.equal([...'localStorage.setItem("x", 1); new BroadcastChannel("c"); addEventListener("storage", f)'.matchAll(API)].length, 3, '긍정 전제: API 이름을 셈');
  const ui = fs.globSync('ui/**/*.{js,html}', { cwd: ROOT });
  assert.ok(ui.includes('ui/widget-frame.js') || ui.includes(path.join('ui', 'widget-frame.js')), '긍정 전제: 위젯 스크립트가 검사 대상에 있음');
  const found = ui.map((f) => [f, [...read(f).matchAll(API)].map((m) => m[0])]).filter(([, a]) => a.length > 0);
  assert.deepEqual(found, [], '저장소·창 사이 통신 API 없음');
});

test('WK6·WN6: 원격 디버깅 경고 문구는 webview_env::WARNING 하나 — proxy_state가 쓰고 위젯 스크립트가 같은 글자를 찾음', () => {
  const m = read('src/core/webview_env.rs').match(/pub const WARNING: &str = "([^"]+)";/);
  assert.ok(m, 'webview_env.rs에 pub const WARNING');
  const warning = m[1];
  assert.ok(warning.includes('원격 디버깅'), `경고 문구: ${warning}`);
  const app = code(read('src/app.rs'));
  assert.equal(app.includes('webview_env::WARNING'), true, 'proxy_state가 상수를 씀');
  assert.equal(app.includes(warning), false, 'app.rs에 같은 글자를 따로 쓰지 않음');
  const js = read('ui/widget-frame.js');
  assert.equal(js.includes(JSON.stringify(warning).slice(1, -1)) || js.includes(warning), true, 'widget-frame.js가 같은 문구를 찾음');
  assert.equal(js.includes('data-widget-warning'), true, '경고 요소 [data-widget-warning]');
});
