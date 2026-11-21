// [PKG-5] 새 동작(정적): 시작 판정은 환경 변수를 원래 바이트(var_os)로 읽어 env_value에 넘기고,
// 정책 값은 첫 하이브에서 바로 돌려주지 않는다(PKG 보고서 F1·F8)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

test('F1: run의 webview_env::assess 호출이 env_value(std::env::var_os(…))를 쓰고 std::env::var(k).ok()는 없음', () => {
  const app = read('src/app.rs');
  const i = app.indexOf('webview_env::assess(');
  assert.ok(i >= 0, 'run이 webview_env::assess를 부름');
  const call = app.slice(i, app.indexOf(';', i));
  assert.match(call, /env_value\(std::env::var_os\(/, `판정 호출: ${call}`);
  assert.equal(app.includes('std::env::var(k).ok()'), false, '유니코드가 아니면 None이 되는 읽기 없음');
});

test('F8: policy_value는 값을 찾자마자 돌려주지 않음(모든 하이브·보기를 봄)', () => {
  const env = read('src/core/webview_env.rs');
  const s = env.indexOf('pub fn policy_value(');
  assert.ok(s >= 0, 'policy_value 있음');
  const body = env.slice(s, env.indexOf('\n}\n', s));
  assert.equal(/return Some\(/.test(body), false, '루프 안에서 첫 값을 바로 돌려주지 않음');
  assert.match(body, /UNREADABLE/, '읽지 못한 값은 UNREADABLE');
});
