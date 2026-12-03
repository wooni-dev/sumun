// [NET-4b] 새 동작(정적): 앱에 수집기 클라이언트를 붙인 자리(docs/ai/net4b-cases.md B6·B9·B16·B29·B30, 결정 D-B1·D-B9)
// - 새 명령 collector_state는 main만(build.rs 목록·default.json), widget.json·core: 묶음 그대로
// - 시험 환경 변수 SUMUN_TEST_COLLECTOR_PIPE는 app.rs의 debug_assertions 안에서 한 번만 읽음, 그 밖 SUMUN_TEST_ 새 길 없음
// - 앱이 쓰는 Os 구현은 WinOs 하나, 보관 코드에 lock().unwrap()·lock().expect( 없음, release 프로필에 debug-assertions 없음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');

test('B9·D-B1: collector_state는 main 창에만, widget·core: 묶음은 그대로', () => {
  const build = read('build.rs');
  const list = build.match(/commands\(&\[([^\]]*)\]\)/);
  assert.ok(list, 'build.rs 명령 목록');
  const names = [...list[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ['proxy_state', 'flows_since', 'set_paused', 'paused', 'flow_detail', 'collector_state', 'conns_since']);
  const main = JSON.parse(read('capabilities/default.json'));
  assert.deepEqual(main.windows, ['main']);
  assert.deepEqual(main.permissions, ['allow-proxy-state', 'allow-flows-since', 'allow-set-paused', 'allow-paused', 'allow-flow-detail', 'allow-collector-state', 'allow-conns-since']);
  const widget = JSON.parse(read('capabilities/widget.json'));
  assert.deepEqual(widget.permissions, ['allow-proxy-state', 'allow-flows-since', 'allow-paused', 'allow-set-paused'], 'widget은 그대로');
  for (const f of ['capabilities/default.json', 'capabilities/widget.json']) assert.equal(read(f).includes('"core:'), false, `${f}에 core: 없음`);
  const app = read('src/app.rs');
  assert.match(app, /generate_handler!\[[^\]]*\bcollector_state\b[^\]]*\]/, 'invoke_handler에 collector_state');
  assert.match(app, /#\[tauri::command\]\s*fn collector_state\(st: tauri::State<'_, AppState>\) -> String/, 'collector_state는 인자 없이 글자만 돌려줌(B11)');
});

test('B6·B29: 시험 환경 변수는 app.rs의 debug_assertions 안에서 한 번, 다른 SUMUN_TEST_ 새 길 없음', () => {
  const app = read('src/app.rs');
  const i = app.indexOf('TEST_PIPE_ENV');
  assert.ok(i >= 0, 'app.rs가 TEST_PIPE_ENV로 시험 이름을 읽음');
  assert.equal(app.indexOf('TEST_PIPE_ENV', i + 1), -1, '읽는 곳은 한 곳');
  const before = app.slice(Math.max(0, i - 300), i);
  assert.match(before, /#\[cfg\(debug_assertions\)\]/, `읽기 앞에 #[cfg(debug_assertions)]: ${before.slice(-160)}`);
  assert.match(app, /net_client::target\(cfg!\(debug_assertions\)/, '대상 고르기에 빌드 종류를 넘김');
  const tests = new Set();
  for (const f of ['src/app.rs', 'src/app_tray.rs', 'src/app_single.rs', 'src/app_nav.rs', 'src/core/net_link.rs', 'src/core/net_client.rs', 'src/core/net_client_win.rs']) {
    for (const m of read(f).matchAll(/SUMUN_TEST_[A-Z_]+/g)) tests.add(m[0]);
  }
  assert.deepEqual([...tests].sort(), ['SUMUN_TEST_COLLECTOR_PIPE'], `앱·클라이언트 소스의 SUMUN_TEST_ 글자: ${[...tests]}`);
  assert.match(app, /Box::new\(WinOs\)/, '앱은 WinOs를 씀');
  assert.equal((app.match(/impl\s+Os\s+for/g) ?? []).length, 0, '앱에 다른 Os 구현 없음(D-B9)');
});

test('B16: 보관 층·앱 명령에 lock().unwrap()·lock().expect( 없음', () => {
  const bad = /\.lock\(\)\s*\.\s*(unwrap\(\)|expect\()/;
  assert.ok(bad.test('x.lock().unwrap()') && bad.test('x.lock() .expect("a")'), '긍정 전제: 검사 꼴이 잡음');
  const link = read('src/core/net_link.rs');
  assert.match(link, /\.lock\(\)/, '긍정 전제: net_link.rs가 잠금을 씀');
  assert.match(link, /into_inner/, '잠금 독은 into_inner로 넘김');
  for (const f of ['src/core/net_link.rs', 'src/app.rs']) assert.equal(bad.test(read(f)), false, `${f}`);
});

test('B30: release 프로필에 debug-assertions 없음', () => {
  const cargo = read('Cargo.toml');
  assert.ok(cargo.includes('[package]'), '긍정 전제: Cargo.toml을 읽음');
  assert.equal(/debug-assertions/.test(cargo), false, 'Cargo.toml에 debug-assertions 설정 없음');
  assert.match(read('src/core/net_link.rs'), /impl Sink for NetLink/, 'NetLink가 Sink — 앱이 클라이언트에 넘김');
  assert.match(read('src/app.rs'), /net_client_win::spawn\(/, '앱이 클라이언트를 띄움');
});
