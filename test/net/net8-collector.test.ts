// [NET-8] 새 동작(정적): ETW 콜백 handle이 목록 이름을 판정 주인에게만(publish_to — P2), 그 판정으로 풀린 이벤트 줄보다 먼저(P4 — D-Y3) 보낸다.
// 사례 docs/ai/net8-cases.md P2·P4. 동작 판은 test/net/net8_names.rs(Tracker·이름 줄 꼴).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');

// 이름이 name인 fn의 본문(다음 최상위 fn/impl/struct 앞까지)
function body(src, name) {
  const re = new RegExp(`\\n(?:pub )?(?:unsafe )?(?:extern "system" )?fn ${name}\\b`);
  const m = re.exec(src);
  if (!m) return '';
  const rest = src.slice(m.index + 1);
  const next = rest.slice(1).search(/\n(?:pub )?(?:unsafe )?(?:extern "system" )?(?:fn|impl|struct|enum|const|static) /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('P4·D-Y3: handle은 take_names의 이름 줄을 이벤트 줄 고리보다 먼저 보냄', () => {
  const h = body(read('src/core/etw.rs'), 'handle');
  assert.ok(h.length > 0, '긍정 전제: fn handle이 있음');
  const loop = h.indexOf('for (ev, owner) in outs');
  assert.ok(loop > 0, '긍정 전제: 이벤트 줄 고리가 있음');
  const names = h.indexOf('take_names()');
  assert.ok(names > 0, 'handle이 take_names()를 부름');
  assert.ok(names < loop, `take_names가 이벤트 줄 고리보다 앞(${names} < ${loop})`);
});

test('P2: 이름 줄은 proc_name_line으로 만들어 publish_to(판정 주인)로만 — publish(모두에게) 0', () => {
  const h = body(read('src/core/etw.rs'), 'handle');
  const names = h.indexOf('take_names()');
  const loop = h.indexOf('for (ev, owner) in outs');
  assert.ok(names > 0 && loop > names, '긍정 전제: 이름 몫 구간이 있음');
  const part = h.slice(names, loop);
  assert.ok(part.includes('proc_name_line('), `이름 몫이 proc_name_line으로 줄을 만듦: ${part}`);
  assert.ok(part.includes('publish_to('), `이름 몫이 publish_to로 보냄: ${part}`);
  assert.equal(/\.publish\(/.test(part), false, `이름 몫에 publish( 0: ${part}`);
});
