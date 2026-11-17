// [INFRA-24] O64 회귀 — 구현 전에도 통과해야 정상(O9): 시각을 보여도 big-unit-todo 판정과 기존 근거 글자는 그대로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBigUnit } from '../../scripts/check-method.mjs';

const todoRule = (lastRun) =>
  checkBigUnit({ id: 'PRX', subnodes: [{ id: 'PRX-T', results: [] }], reportText: '검토 에이전트 확인', lastRun }).find((x) => x.rule === 'big-unit-todo');

test('O64 회귀: 전체·실패 0·대기 0이면 ✅, 근거에 실행 여부·실패·대기', () => {
  const r = todoRule({ at: '2026-11-17T09:40:28.305Z', full: true, failed: 0, bigTodo: { PRX: { todo: 0 } } });
  assert.equal(r.ok, true);
  assert.match(r.detail, /전체 실행 예, 실패 0, PRX 대기 0개/);
});

test('O64 회귀: 일부 실행·실패·대기가 남으면 ❌', () => {
  assert.equal(todoRule({ at: 'x', full: false, failed: 0, bigTodo: {} }).ok, false);
  assert.equal(todoRule({ at: 'x', full: true, failed: 2, bigTodo: {} }).ok, false);
  assert.equal(todoRule({ at: 'x', full: true, failed: 0, bigTodo: { PRX: { todo: 1 } } }).ok, false);
});

test('O64 회귀: 기록이 없으면 ❌ "마지막 실행 기록 … 없음"', () => {
  const r = todoRule(undefined);
  assert.equal(r.ok, false);
  assert.match(r.detail, /마지막 실행 기록\(\.claude\/state\/last-run\.json\) 없음/);
});
