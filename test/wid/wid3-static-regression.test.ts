// [WID-3] 회귀(구현 전에도 통과해야 정상 — red 대상 아님, O9·O15): 창 만들기의 다른 길(wid3-cases WK8).
// WebviewWindow::builder·from_config·WindowBuilder::new·add_child·tauri 창 타입 별칭은 WD3 정적 검사(wid1-static의 ::new 세기)를 피한다 — 제품 소스에 없어야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const srcFiles = () => fs.globSync('src/**/*.rs', { cwd: ROOT });
// 주석 줄은 보지 않는다
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

const OTHER_WAYS = [
  /\b(?:WebviewWindow|Webview|WebviewWindowBuilder|WebviewBuilder|WindowBuilder|Window)::(?:builder|from_config)\s*\(/g,
  /\bWindowBuilder::new\s*\(/g,
  /\.add_child\s*\(/g,
  /\buse\s+tauri::[^;]*\b(?:WebviewWindowBuilder|WebviewBuilder|WindowBuilder|WebviewWindow|Webview)\s+as\s+\w+/g,
];
const otherWays = (t) => OTHER_WAYS.reduce((n, re) => n + [...code(t).matchAll(re)].length, 0);

test('WK8: 창 만들기는 WebviewWindowBuilder::new 길만(다른 길 0), tauri.conf 창 목록 빈 배열', () => {
  const sample = 'let a = WebviewWindow::builder(app, "x", u);\nlet b = WebviewWindowBuilder::from_config(app, &c)?;\nlet c = WindowBuilder::new(app, "y");\nw.add_child(wb, p, s)?;\nuse tauri::{WebviewWindowBuilder as B};\n// Webview::builder(\nlet d = WebviewWindowBuilder::new(app, "z", u);';
  assert.equal(otherWays(sample), 5, '긍정 전제: 다른 길 다섯 가지를 셈(주석·::new 제외)');
  const files = srcFiles();
  assert.ok(files.length > 0, '긍정 전제: 제품 소스 파일을 읽음');
  const found = files.map((f) => [f, otherWays(read(f))]).filter(([, n]) => n > 0);
  assert.deepEqual(found, [], '제품 소스에 창 만들기 다른 길 없음');
  assert.deepEqual(JSON.parse(read('tauri.conf.json')).app.windows, [], 'tauri.conf app.windows = []');
});
