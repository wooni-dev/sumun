// [INFRA-33] 새 동작(check-method): test-edits — 이 노드 커밋·병합 브랜치의 다른 이름 커밋이 이 노드가 만들지 않은 test/ 파일을 바꾸거나(W40·W41),
// "테스트:"가 아닌 커밋이 test/ 파일을 더하거나, 병합 커밋 결합 diff에 test/가 있으면(W41) ❌. 허용 커밋(O40)이면 ⚠ 허용됨(허용 기록 대조 O88).
// checkBigUnit report-allowed-fixes — 하위 노드의 ⚠ 커밋 해시가 보고서에 빠지면 ❌(W42). 사례: docs/ai/infra30-cases.md W40~W42.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCommits, checkBigUnit } from '../../scripts/check-method.mjs';

const MSG = '- 왜: 이유\n- 검증: 결과';
const MIN = 60 * 1000;
const T0 = 1_900_000_000_000;
const SINCE = T0 - 60 * MIN;
const c = (hash, subject, files, added = [], time = T0 + 10 * MIN) => ({ hash, subject, body: MSG, files, added, time });
const NEW = 'test/prx/PRX-9.test.ts';
const OLD = 'test/prx/old.test.ts';
const PLAN = c('p0', '[PRX-9] 계획: 무엇', ['docs/ai/progress.md']);
const TEST = c('a1', '[PRX-9] 테스트: 무엇', [NEW], [NEW]);
const IMPL = c('b2', '[PRX-9] server.ts: 무엇', ['src/proxy/server.ts']);
const UNLOCK = { kind: 'unlock', at: T0 };
const run = (extra, { branchCommits = [], mergeEdits = [], progressText = '', log = [UNLOCK], applies = true } = {}) => {
  const rs = checkCommits({ id: 'PRX-9', commits: [PLAN, TEST, IMPL, ...extra], docExists: true, laterCommits: [IMPL, ...extra], progressText, unlockLog: log, unlockLogSince: SINCE, testEditRuleApplies: applies, branchCommits, mergeEdits });
  return rs.find((r) => r.rule === 'test-edits') ?? { ok: undefined, detail: '(test-edits 규칙 없음)' };
};

test('W40 긍정 전제: 이 노드가 새 테스트 파일만 더하고 다른 테스트를 안 고치면 test-edits ✅', () => {
  const r = run([]);
  assert.equal(r.ok, true, r.detail);
});

test('W40: 구현 커밋이 다른 노드의 기존 테스트를 고치면 test-edits ❌, 근거에 커밋과 파일', () => {
  const r = run([c('d4', '[PRX-9] proxy.ts: 무엇', ['src/proxy/proxy.ts', OLD])]);
  assert.deepEqual([r.ok, /d4/.test(r.detail), r.detail.includes(OLD)], [false, true, true], r.detail);
});

test('W40: 허용 커밋(제목 "(사용자 허용", progress 줄, unlock 30분 안)이 기존 테스트를 고치면 ⚠ 허용됨(warn), 30분 밖이면 ⚠ 확인 필요(check), 해시를 hashes에', () => {
  const fix = (h, t) => c(h, '[PRX-9] 테스트 수정(사용자 허용): 무엇', [OLD], [], t);
  const ok = run([fix('e5', T0 + 5 * MIN)], { progressText: '- e5 허용 — 사용자 "테스트 수정 허용"\n' });
  const late = run([fix('e6', T0 + 31 * MIN)], { progressText: '- e6 허용 — 사용자 "테스트 수정 허용"\n' });
  assert.deepEqual([ok.ok, late.ok, ok.hashes, /허용 기록 안/.test(ok.detail ?? '')], ['warn', 'check', ['e5'], true], `${ok.detail}\n${late.detail}`);
});

test('W40: "테스트:" 커밋이라도 기존(다른 노드) 테스트를 고치면 ❌, 구현 커밋이 새 test/ 파일을 더해도 ❌', () => {
  const t2 = run([c('f6', '[PRX-9] 테스트: 더', [OLD])]);
  const add = run([c('g7', '[PRX-9] server.ts: 무엇', ['src/proxy/server.ts', 'test/prx/sneak.test.ts'], ['test/prx/sneak.test.ts'])]);
  assert.deepEqual([t2.ok, add.ok], [false, false], `${t2.detail}\n${add.detail}`);
});

test('W41: 병합 브랜치의 다른 이름 커밋([RULE])이 기존 테스트를 고치면 ❌, 병합 커밋 결합 diff에 test/가 있으면 ❌, 결합 diff가 비면 ✅', () => {
  const rule = run([], { branchCommits: [c('h8', '[RULE] 무엇', ['CLAUDE.md', OLD])] });
  const evil = run([], { mergeEdits: [{ hash: 'm9', files: [OLD] }] });
  const clean = run([], { mergeEdits: [{ hash: 'm9', files: [] }] });
  assert.deepEqual([rule.ok, /h8/.test(rule.detail), evil.ok, /m9/.test(evil.detail), clean.ok], [false, true, false, true, true], [rule.detail, evil.detail, clean.detail].join('\n'));
});

test('규칙 도입 전 작업이면 test-edits ➖(null) — 기존 테스트를 고쳤어도', () => {
  const r = run([c('d4', '[PRX-9] proxy.ts: 무엇', [OLD])], { applies: false });
  assert.equal(r.ok, null, r.detail);
});

test('W42: 하위 노드의 ⚠ 허용 커밋 해시가 보고서에 없으면 report-allowed-fixes ❌, 있으면 ✅, 보고서 전이면 ➖', () => {
  const subnodes = [
    { id: 'PRX-T', results: [{ rule: 'x', ok: true }] },
    { id: 'PRX-9', results: [{ rule: 'test-edits', ok: 'warn', detail: 'e5', hashes: ['e5'] }] },
  ];
  const lastRun = { full: true, failed: 0, bigTodo: {} };
  const pick = (rs) => rs.find((r) => r.rule === 'report-allowed-fixes')?.ok;
  const missing = pick(checkBigUnit({ id: 'PRX', subnodes, reportText: '검토 에이전트 확인', lastRun }));
  const listed = pick(checkBigUnit({ id: 'PRX', subnodes, reportText: '검토 에이전트 확인\n| e5 | 허용 |', lastRun }));
  const before = pick(checkBigUnit({ id: 'PRX', subnodes, reportText: undefined, lastRun, beforeReport: true }));
  assert.deepEqual([missing, listed, before], [false, true, null]);
});
