// [NET-8] 회귀(구현 전에도 통과가 정상 — O9): 목록 이름 해석 parse_procs_named는 바이트 조각만 본다 — 이름 포인터를 메모리 주소로 따라가지 않음(P15).
// 동작 판(가짜 버퍼 시작 주소)은 test/net/net8_names.rs n1. 사례 docs/ai/net8-cases.md P15.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const read = (f) => (existsSync(path.join(ROOT, f)) ? readFileSync(path.join(ROOT, f), 'utf8') : '');

function body(src, name) {
  const re = new RegExp(`\\n(?:pub )?(?:unsafe )?(?:extern "system" )?fn ${name}\\b`);
  const m = re.exec(src);
  if (!m) return '';
  const rest = src.slice(m.index + 1);
  const next = rest.slice(1).search(/\n(?:pub )?(?:unsafe )?(?:extern "system" )?(?:fn|impl|struct|enum|const|static) /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('P15: parse_procs_named 본문에 unsafe·raw 포인터 읽기 0', () => {
  const b = body(read('src/core/owner_win.rs'), 'parse_procs_named');
  assert.ok(b.length > 0, '긍정 전제: fn parse_procs_named가 있음');
  assert.ok(/fn parse_procs_named\(\s*b: &\[u8\]/.test(b), '긍정 전제: 바이트 조각을 받음');
  for (const bad of ['unsafe', 'from_raw_parts', '*const', '*mut', 'read_unaligned', 'as_ptr']) {
    assert.equal(b.includes(bad), false, `parse_procs_named 안에 ${bad} 0`);
  }
});
