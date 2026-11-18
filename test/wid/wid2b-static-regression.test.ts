// [WID-2b] 회귀(구현 전에도 통과해야 정상 — O9·O15): 프록시 길은 한 번만 실행 통로를 모른다(wid2b-cases WP6).
// 시스템 프록시가 sumun이면 모든 웹 페이지 요청이 프록시 포트로 오므로, 프록시 포트의 특수 요청이 "보여라"·"나 sumun"이 되면 안 된다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '');
const code = (t) => t.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');

test('WP6: 프록시 길(relay·http1·tunnel)은 한 번만 실행 통로를 부르지 않음', () => {
  const files = ['src/core/relay.rs', 'src/core/http1.rs', 'src/core/tunnel.rs'];
  for (const f of files) assert.ok(read(f).length > 0, `긍정 전제: ${f} 있음`);
  // 긍정 전제: 검사 정규식이 표본 글자를 잡음
  assert.match('use crate::core::single::signal_name;', /\bsingle::|app_single|signal_name|sumun-show/);
  const hit = files.filter((f) => /\bsingle::|app_single|signal_name|sumun-show/.test(code(read(f))));
  assert.deepEqual(hit, [], `프록시 길에 통로: ${hit.join(', ')}`);
});
