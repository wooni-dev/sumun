// [PKG-2] 새 동작(정적): 두 창 모두 sumun\webview 폴더, 창 열기 실패는 패닉 대신 고정 안내·종료 코드 4,
// 웹뷰 폴더 지정 경고는 고정 상수, 설정 경로도 같은 기준(docs/ai/pkg-cases.md F5·K8·K9·K36)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

test('F5: main·위젯 WebviewWindowBuilder 모두 .data_directory(', () => {
  const app = read('src/app.rs');
  const chains = app.split('WebviewWindowBuilder::new(').slice(1).map((s) => s.slice(0, s.indexOf('.build()')));
  assert.equal(chains.length, 2, `창 만드는 곳 2개(main·위젯): ${chains.length}`);
  for (const c of chains) assert.match(c, /\.data_directory\(/, `창마다 .data_directory: ${c.slice(0, 60)}`);
});

test('K9: run 실패는 .expect 패닉이 아니라 고정 안내 + exit(4)', () => {
  const app = read('src/app.rs');
  assert.equal(app.includes('.expect("sumun 창을 열지 못했습니다")'), false, '.run(...).expect 없음');
  const i = app.indexOf('.run(tauri::generate_context!())');
  assert.ok(i >= 0, '.run(tauri::generate_context!()) 있음');
  const tail = app.slice(i, i + 600);
  assert.match(tail, /exit\(4\)/, 'run 실패 가지에 exit(4)');
  assert.equal(/format!/.test(tail), false, '안내 글자는 고정');
});

test('K8·K36: proxy_state가 webview_env::DATA_WARNING을 쓰고, Settings::load가 sumun_dir을 씀', () => {
  const app = read('src/app.rs');
  const ps = app.slice(app.indexOf('fn proxy_state('), app.indexOf('fn proxy_state(') + 1200);
  assert.match(ps, /webview_env::DATA_WARNING/, 'proxy_state가 DATA_WARNING을 붙임');
  const env = read('src/core/webview_env.rs');
  const m = env.match(/pub const DATA_WARNING: &str = "([^"]*)";/);
  assert.ok(m && m[1].startsWith('⚠') && m[1].includes('웹뷰 데이터 폴더'), `DATA_WARNING 고정 글자: ${m?.[1]}`);
  const allow = read('src/core/allow.rs');
  const load = allow.slice(allow.indexOf('pub fn load('), allow.indexOf('pub fn load(') + 800);
  assert.match(load, /sumun_dir\(/, 'Settings::load가 sumun_dir을 부름');
});
