// [PKG-1] 새 동작(정적): 릴리스 시작 거부는 포트·설정·bind보다 먼저, 안내 글자는 고정(docs/ai/pkg-cases.md K34·K35)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const app = readFileSync(path.join(ROOT, 'src/app.rs'), 'utf8');
const runBody = () => {
  const i = app.indexOf('pub fn run()');
  assert.ok(i >= 0, 'src/app.rs에 pub fn run()');
  return app.slice(i);
};

test('K34: run 안에서 webview_env::assess가 Settings::load·port_from_args·bind_both보다 앞', () => {
  const r = runBody();
  const a = r.indexOf('webview_env::assess(');
  assert.ok(a >= 0, 'run이 webview_env::assess를 부름');
  for (const later of ['Settings::load(', 'port::port_from_args(', 'listen::bind_both(']) {
    const k = r.indexOf(later);
    assert.ok(k > a, `${later}가 assess보다 뒤(assess ${a}, ${later} ${k})`);
  }
});

test('K35: 거부 가지는 릴리스에서만(cfg!(debug_assertions)), 종료 코드 3, 안내 글자에 format! 없음', () => {
  const r = runBody();
  const a = r.indexOf('webview_env::assess(');
  assert.ok(a >= 0, 'run이 webview_env::assess를 부름');
  const head = r.slice(a, r.indexOf('Settings::load(') > a ? r.indexOf('Settings::load(') : a + 1500);
  assert.match(head, /cfg!\(debug_assertions\)/, '거부 판단에 cfg!(debug_assertions)');
  assert.match(head, /refuse_release\(/, '거부는 refuse_release를 부름');
  const f = app.indexOf('fn refuse_release(');
  assert.ok(f >= 0, 'src/app.rs에 fn refuse_release');
  const body = app.slice(f, app.indexOf('\n}\n', f));
  assert.match(body, /exit\(3\)/, 'refuse_release가 종료 코드 3');
  assert.equal(/format!|\{[a-z_]+\}/.test(body), false, 'refuse_release 안내 글자는 고정(format! 없음, 값을 되비추지 않음)');
});
