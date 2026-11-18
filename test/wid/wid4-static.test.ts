// [WID-4] 위젯 표시 정적 검사 — 새 동작
// - 위젯 화면이 text.js(숨은 문자·호스트 함수) 다음에 widget.js를 읽고, 건수·멈춤 단추·줄 목록 자리가 html에 있다.
// - widget.js는 기록 글자를 textContent로만 넣는다: HTML 해석·코드 실행·속성 쓰기 API 0(wid-cases WD11).
// - widget.js가 부르는 앱 명령은 위젯 넷 안(WJ12 (나)·WN5 (가) — 새 명령 없음).
// 인라인 코드·저장소·창 사이 통신 금지는 WID-3 회귀(wid3-static WK9·WK12)가 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '');
// 주석을 뺀 코드(줄 주석·블록 주석)
const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const WIDGET = ['proxy_state', 'flows_since', 'paused', 'set_paused'];

test('위젯 화면: 스크립트 순서 text.js → widget.js, 건수·멈춤 단추·줄 목록 자리', () => {
  const h = read('ui/widget.html');
  const srcs = [...h.matchAll(/<script\s+[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.includes('widget.js'), `widget.js를 읽음: ${JSON.stringify(srcs)}`);
  assert.ok(srcs.includes('text.js'), `text.js를 읽음: ${JSON.stringify(srcs)}`);
  assert.ok(srcs.indexOf('text.js') < srcs.indexOf('widget.js'), 'text.js가 widget.js보다 먼저');
  for (const need of ['data-widget-count', 'data-widget-rows', 'data-action="pause"']) assert.equal(h.includes(need), true, `widget.html에 ${need}`);
  // 자리는 위젯 본문 안
  const body = /<main data-widget-body>([\s\S]*?)<\/main>/.exec(h)?.[1] ?? '';
  assert.equal(body.includes('data-widget-rows'), true, '줄 목록은 [data-widget-body] 안');
});

test('WD11: widget.js는 HTML 해석·코드 실행·속성 쓰기 API를 쓰지 않는다(긍정 전제: textContent를 씀)', () => {
  const s = code(read('ui/widget.js'));
  assert.match(s, /\.textContent\s*=/, '긍정 전제: textContent로 글자를 넣음');
  const bad = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'Function(', 'setAttribute(', '.href', '.src', 'DOMParser', 'createContextualFragment', 'srcdoc']
    .filter((k) => s.includes(k));
  assert.deepEqual(bad, [], `금지 API: ${bad.join(', ')}`);
});

test('WJ12·WN5: widget.js가 부르는 앱 명령은 위젯 넷 안(긍정 전제: flows_since·set_paused·paused를 부름)', () => {
  const s = code(read('ui/widget.js'));
  const called = [...new Set([...s.matchAll(/invoke\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]))];
  for (const need of ['flows_since', 'set_paused', 'paused']) assert.equal(called.includes(need), true, `${need}을 부름: ${JSON.stringify(called)}`);
  assert.deepEqual(called.filter((c) => !WIDGET.includes(c)), [], `위젯 넷 밖 명령: ${JSON.stringify(called)}`);
  // 명령 이름을 글자로 만들어 부르지 않는다(invoke 첫 인자가 글자 그대로)
  const dynamic = [...s.matchAll(/invoke\(\s*([^'"\s)])/g)].map((m) => m[0]);
  assert.deepEqual(dynamic.filter((d) => !/invoke\(\s*cmd/.test(d)), [], `글자가 아닌 명령 이름: ${JSON.stringify(dynamic)}`);
});
