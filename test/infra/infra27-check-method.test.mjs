// [INFRA-27] 새 동작(O88·O90):
//   O88 — checkCommits({ unlockLog, unlockLogSince }): 허용 커밋(time, ms)이 unlock 기록 뒤 30분 안(사이에 lock 없음)인지 대조.
//         안이거나 기록 도입 전이면 ⚠ 허용됨(warn) + 근거에 대조 결과, 밖이거나 기록이 없으면 ⚠ 확인 필요(check).
//   O90 — checkBigUnit({ beforeReport }): 보고서가 없으면 big-unit-report·big-unit-review = ➖(null) "보고서 전".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCommits, checkBigUnit } from '../../scripts/check-method.mjs';

const MSG = '- 왜: 이유\n- 검증: 결과';
const c = (hash, subject, files, time) => ({ hash, subject, body: MSG, files, time });
const byRule = (rs) => Object.fromEntries(rs.map((r) => [r.rule, r]));
const MIN = 60 * 1000;
const T0 = 1_800_000_000_000; // unlock 시각
const SINCE = T0 - 60 * MIN; // 기록 도입 시각

const PLAN = c('p0', '[PRX-9] 계획: 무엇', ['docs/ai/progress.md']);
const TEST = c('a1', '[PRX-9] 테스트: 무엇', ['test/prx/PRX-9.test.ts']);
const IMPL = c('b2', '[PRX-9] server.ts: 무엇', ['src/proxy/server.ts']);
const allowed = (hash, time) => c(hash, '[PRX-9] 테스트 수정(사용자 허용): 무엇', ['test/prx/PRX-9.test.ts'], time);
const run = (later, extra) => {
  const progressText = later.map((x) => `- ${x.hash} 허용\n`).join('');
  return byRule(checkCommits({ id: 'PRX-9', commits: [PLAN, TEST, IMPL, ...later], docExists: true, laterCommits: [IMPL, ...later], progressText, ...extra }))['test-unchanged'];
};
const LOG = [
  { kind: 'ignored', at: T0 - 10 * MIN, prompt: '다음에 테스트 수정 허용할게' },
  { kind: 'unlock', at: T0, prompt: '테스트 수정 허용' },
];

test('O88: unlock 뒤 30분 안의 허용 커밋은 ⚠ 허용됨이고 근거에 "허용 기록 안"과 그 커밋', () => {
  const r = run([allowed('e5', T0 + 7 * MIN), allowed('e6', T0 + 29 * MIN)], { unlockLog: LOG, unlockLogSince: SINCE });
  assert.deepEqual([r.ok, /허용 기록 안/.test(r.detail), /e5/.test(r.detail), /e6/.test(r.detail)], ['warn', true, true, true], r.detail);
});

test('O88: 30분 밖·unlock 전·사이에 lock이 있는 허용 커밋이 하나라도 있으면 ⚠ 확인 필요(check), 근거에 "허용 기록 밖"', () => {
  const late = run([allowed('e5', T0 + 5 * MIN), allowed('e7', T0 + 31 * MIN)], { unlockLog: LOG, unlockLogSince: SINCE });
  const early = run([allowed('e8', T0 - 2 * MIN)], { unlockLog: LOG, unlockLogSince: SINCE });
  const locked = run([allowed('e9', T0 + 10 * MIN)], { unlockLog: [...LOG, { kind: 'lock', at: T0 + 3 * MIN, prompt: '테스트 잠금' }], unlockLogSince: SINCE });
  assert.deepEqual(
    [late.ok, /허용 기록 밖[^,]*e7|e7[^,]*허용 기록 밖/.test(late.detail), early.ok, locked.ok],
    ['check', true, 'check', 'check'],
    `${late.detail} / ${early.detail} / ${locked.detail}`,
  );
});

test('O88: 기록 도입 전 커밋은 ⚠ 허용됨("허용 기록 도입 전"), 도입 뒤인데 기록 파일이 없으면 ⚠ 확인 필요("허용 기록 없음")', () => {
  const before = run([allowed('e5', SINCE - 5 * MIN)], { unlockLog: LOG, unlockLogSince: SINCE });
  const none = run([allowed('e6', T0 + 5 * MIN)], { unlockLog: undefined, unlockLogSince: SINCE });
  assert.deepEqual([before.ok, /허용 기록 도입 전/.test(before.detail), none.ok, /허용 기록 없음/.test(none.detail)], ['warn', true, 'check', true], `${before.detail} / ${none.detail}`);
});

test('O90: beforeReport이고 보고서가 없으면 big-unit-report·big-unit-review는 ➖(null) "보고서 전", 보고서가 있으면 지금처럼 판정', () => {
  const sub = { id: 'PRX-T', results: [] };
  const pre = byRule(checkBigUnit({ id: 'PRX', subnodes: [sub], reportText: undefined, lastRun: undefined, beforeReport: true }));
  const has = byRule(checkBigUnit({ id: 'PRX', subnodes: [sub], reportText: '# 보고서\n검토 에이전트 확인: 일치 3', lastRun: undefined, beforeReport: true }));
  assert.deepEqual(
    [pre['big-unit-report'].ok, pre['big-unit-review'].ok, /보고서 전/.test(pre['big-unit-report'].detail), /보고서 전/.test(pre['big-unit-review'].detail), has['big-unit-report'].ok, has['big-unit-review'].ok],
    [null, null, true, true, true, true],
  );
});
