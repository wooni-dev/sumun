// [INFRA-30] 새 동작(check-method): 자가 허용 커밋 = 제목 "(자가 허용", progress.md 한 줄에 해시와 "자가 허용", 허용 기록의 self-unlock(30분 안, 그 파일 포함).
// 맞으면 test-unchanged ⚠(warn) "자가 허용", 기록이 없거나 파일이 다르면 ⚠ 확인 필요(check). 사례: docs/ai/infra30-cases.md W38.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCommits } from '../../scripts/check-method.mjs';

const MSG = '- 왜: 이유\n- 검증: 결과';
const c = (hash, subject, files, time) => ({ hash, subject, body: MSG, files, time });
const MIN = 60 * 1000;
const T0 = 1_900_000_000_000;
const SINCE = T0 - 60 * MIN;
const F = 'test/prx/PRX-9.test.ts';
const PLAN = c('p0', '[PRX-9] 계획: 무엇', ['docs/ai/progress.md']);
const TEST = c('a1', '[PRX-9] 테스트: 무엇', [F]);
const IMPL = c('b2', '[PRX-9] server.ts: 무엇', ['src/proxy/server.ts']);
const selfFix = (hash, time) => c(hash, '[PRX-9] 테스트 수정(자가 허용): 무엇', [F], time);
const run = (later, log) => {
  const progressText = later.map((x) => `- ${x.hash} 자가 허용(docs/ai/self-unlock/r.md)\n`).join('');
  const rs = checkCommits({ id: 'PRX-9', commits: [PLAN, TEST, IMPL, ...later], docExists: true, laterCommits: [IMPL, ...later], progressText, unlockLog: log, unlockLogSince: SINCE });
  return rs.find((r) => r.rule === 'test-unchanged');
};
const SELF = (files) => ({ kind: 'self-unlock', at: T0, node: 'PRX-9', files, record: 'docs/ai/self-unlock/r.md', recordCommit: 'abc' });

test('W38: 자가 허용 기록(30분 안, 그 파일 포함)과 맞는 "(자가 허용" 커밋은 ⚠ 허용됨(warn)이고 근거에 "자가 허용"과 기록 경로', () => {
  const r = run([selfFix('e5', T0 + 5 * MIN)], [SELF([F])]);
  assert.deepEqual([r.ok, /자가 허용/.test(r.detail), /docs\/ai\/self-unlock\/r\.md/.test(r.detail)], ['warn', true, true], r.detail);
});

test('W38: 자가 허용 기록이 없거나·30분 밖이거나·그 파일이 기록 목록에 없으면 ⚠ 확인 필요(check)', () => {
  const none = run([selfFix('e5', T0 + 5 * MIN)], []);
  const late = run([selfFix('e6', T0 + 31 * MIN)], [SELF([F])]);
  const other = run([selfFix('e7', T0 + 5 * MIN)], [SELF(['test/prx/other.test.ts'])]);
  assert.deepEqual([none.ok, late.ok, other.ok], ['check', 'check', 'check'], [none.detail, late.detail, other.detail].join('\n'));
});
