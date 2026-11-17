// [INFRA-24] O64 — 새 동작(구현 전에는 실패해야 정상)
//   checkBigUnit의 big-unit-todo 근거에 마지막 npm test 기록(last-run.json)의 시각 `at`을 보인다.
//   감사자·검토 에이전트의 실행이 기록을 덮었는지, 보고서의 실행과 같은 기록인지 사람이 대조할 수 있게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBigUnit } from '../../scripts/check-method.mjs';

const todoRule = (lastRun) => {
  const r = checkBigUnit({ id: 'PRX', subnodes: [{ id: 'PRX-T', results: [] }], reportText: '검토 에이전트 확인', lastRun }).find((x) => x.rule === 'big-unit-todo');
  assert.ok(r, 'big-unit-todo 규칙이 결과에 있어야 함');
  return r;
};

test('O64: 통과한 기록이면 big-unit-todo 근거에 기록 시각이 나온다', () => {
  const r = todoRule({ at: '2026-11-17T09:40:28.305Z', full: true, failed: 0, bigTodo: {} });
  assert.equal(r.ok, true);
  assert.match(r.detail, /기록 시각 2026-11-17T09:40:28\.305Z/);
});

test('O64: 실패가 남은 기록이어도 근거에 기록 시각이 나온다', () => {
  const r = todoRule({ at: '2026-11-16T14:51:13.000Z', full: true, failed: 1, bigTodo: {} });
  assert.equal(r.ok, false);
  assert.match(r.detail, /기록 시각 2026-11-16T14:51:13\.000Z/);
});

test('O64: 기록에 시각이 없으면 "기록 시각 없음"', () => {
  const r = todoRule({ full: true, failed: 0, bigTodo: {} });
  assert.match(r.detail, /기록 시각 없음/);
});
