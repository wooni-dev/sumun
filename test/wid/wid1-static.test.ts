// [WID-1] 정적 검사(WD3 시작): 제품 소스의 창 만들기마다 웹뷰 요청 차단(block_outside_requests)을 건다 — 새 동작
// 근거: Tauri는 창(웹뷰)마다 처리기를 따로 건다. 하나라도 빠지면 그 창의 바깥 이동이 요청 머리를 내보낸다(wid-cases WD1·WD3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const src = () => fs.globSync('src/**/*.rs', { cwd: ROOT }).map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
// 주석 줄은 세지 않는다
const code = (t) => t.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const count = (t, re) => [...code(t).matchAll(re)].length;
const BUILDERS = /\b(?:WebviewWindowBuilder|WebviewBuilder)::new\s*\(/g;
// 정의(fn block_outside_requests)는 빼고 부름만 센다
const CALLS = /(?<!fn\s)\bblock_outside_requests\s*\(/g;

test('WD3: src/의 창 만들기 수 = block_outside_requests 부름 수 (1개 이상)', () => {
  assert.equal(count('let w = WebviewWindowBuilder::new(app, "x", u);\n// WebviewBuilder::new(\nfn block_outside_requests(w: &W) {}\nblock_outside_requests(&w)?;', BUILDERS), 1, '긍정 전제: 창 만들기를 셈(주석 제외)');
  assert.equal(count('fn block_outside_requests(w: &W) {}\nblock_outside_requests(&w)?;\napp_nav::block_outside_requests(&w2)?;', CALLS), 2, '긍정 전제: 부름만 셈(정의 제외)');
  const s = src();
  const builders = count(s, BUILDERS);
  assert.ok(builders >= 1, `긍정 전제: 제품 소스에 창 만들기 ${builders}개`);
  assert.equal(count(s, CALLS), builders, '창 만들기마다 웹뷰 요청 차단을 건다');
});
