// [INFRA-23] 회귀: 구현 전에도 통과해야 하는 것 — 따로 묶음 파일별 고정 키 모양(Q2)과 full 판정(Y4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runnerFailures, isFull } from '../../scripts/node-plan.mjs';

test('Q2·Y4: missing의 "serial::<파일>"은 node::runner::serial::<파일> 고정 키 실패', () => {
  const out = runnerFailures({ problems: [], missing: ['serial::test/app/c.test.mjs', 'serial::test/core/d.test.ts'] });
  assert.deepEqual(out.map((x) => [x.key, x.failed]), [
    ['node::runner::serial::test/app/c.test.mjs', true],
    ['node::runner::serial::test/core/d.test.ts', true],
  ]);
});

test('Y4: 빠진 파일이 하나라도 있으면 full 거짓, 없으면 참', () => {
  const rust = { applicable: false };
  assert.equal(isFull({ argsGiven: false, problems: [], missing: ['serial::test/app/c.test.mjs'], rust }), false);
  assert.equal(isFull({ argsGiven: false, problems: [], missing: [], rust }), true);
});
