// [NET-6] 새 동작(정적): 연결 칸 화면의 명령 등록·소스 경계(docs/ai/net6-cases.md V2·V3·V14·V27, 결정 D-V1)
// - 새 명령 conns_since는 build.rs 목록 = generate_handler! = default.json(main)에 함께 있고, widget.json에는 없음(V2)
// - conns_since는 struct 인자 하나(ConnQuery)만 받고 본문은 보관 층 읽기뿐 — 파이프·쓰기 없음(V3)
// - ui/net.js에 HTML 해석·문자열 실행 길 0, index.html에 인라인 스크립트·on* 속성 0, CSP 그대로(V14·V27)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost";

test('V2: conns_since는 build.rs·generate_handler!·default.json(main)에 함께, widget.json에는 없음', () => {
  const list = read('build.rs').match(/commands\(&\[([^\]]*)\]\)/);
  const built = list ? [...list[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
  const gen = read('src/app.rs').match(/generate_handler!\[([^\]]*)\]/);
  const handled = gen ? gen[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
  const main = JSON.parse(read('capabilities/default.json') || '{}');
  const widget = JSON.parse(read('capabilities/widget.json') || '{}');
  const allowed = (main.permissions ?? []).map((p) => p.replace(/^allow-/, '').replaceAll('-', '_'));
  assert.equal(built.includes('conns_since'), true, `build.rs 목록에 conns_since: ${built}`);
  assert.deepEqual([...handled].sort(), [...built].sort(), 'generate_handler! = build.rs 목록');
  assert.deepEqual([...allowed].sort(), [...built].sort(), 'default.json(main) = build.rs 목록');
  assert.deepEqual(main.windows, ['main'], 'default.json은 main만');
  assert.equal((widget.permissions ?? []).some((p) => p.includes('conns')), false, 'widget.json에 conns_since 없음');
  assert.deepEqual(widget.permissions, ['allow-proxy-state', 'allow-flows-since', 'allow-paused', 'allow-set-paused'], 'widget은 그대로');
});

test('V3: conns_since는 ConnQuery 하나만 받고 보관 층의 page만 부름(파이프·쓰기 없음)', () => {
  const app = read('src/app.rs');
  const m = app.match(/#\[tauri::command\]\s*fn conns_since\(([^)]*)\)\s*->\s*([^{]+)\{([^}]*)\}/);
  assert.ok(m, 'app.rs에 #[tauri::command] fn conns_since');
  assert.equal(m[1].replace(/\s+/g, ' ').trim(), "q: ConnQuery, st: tauri::State<'_, AppState>", `인자: ${m[1]}`);
  assert.equal(m[2].trim(), 'ConnPage', `돌려주는 형: ${m[2]}`);
  const body = m[3].trim();
  assert.equal(body, 'st.net.page(q.after)', `본문은 page 읽기뿐: ${body}`);
  const link = read('src/core/net_link.rs');
  assert.match(link, /#\[serde\(deny_unknown_fields\)\]\s*pub struct ConnQuery/, 'ConnQuery는 모르는 칸 거부');
});

test('V14·V27: net.js에 HTML 해석·문자열 실행 길 0, index.html은 net.js를 파일로만, CSP 그대로', () => {
  const js = read('ui/net.js');
  assert.ok(js.length > 0, '긍정 전제: ui/net.js 있음');
  assert.match(js, /textContent/, '긍정 전제: 글자는 textContent로');
  for (const bad of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function/, /setAttribute\(\s*['"]on/i, /\.on[a-z]+\s*=/, /DOMParser/, /createContextualFragment/, /srcdoc/]) {
    assert.equal(bad.test(js), false, `net.js에 ${bad} 없음`);
  }
  const html = read('ui/index.html');
  assert.match(html, /<script src="net\.js"><\/script>/, 'index.html이 net.js를 부름');
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, '인라인 <script> 0');
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'on* 속성 0');
  const conf = JSON.parse(read('tauri.conf.json') || '{}');
  assert.equal(conf.app?.security?.csp, CSP, 'CSP 그대로');
  for (const f of ['capabilities/default.json', 'capabilities/widget.json']) assert.equal(read(f).includes('"core:'), false, `${f}에 core: 없음`);
});
