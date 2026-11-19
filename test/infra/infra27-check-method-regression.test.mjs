// [INFRA-27] 회귀(구현 전에도 통과해야 정상, O9): 새 인자(unlockLog·unlockLogSince·beforeReport)나 커밋 시각(time)이 없으면 지금과 같은 결과.
// 긍정 전제(O30): 같은 입력에서 허용 기록이 없는 수정은 ❌로 잡힌다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCommits, checkBigUnit } from '../../scripts/check-method.mjs';

const MSG = '- 왜: 이유\n- 검증: 결과';
const c = (hash, subject, files) => ({ hash, subject, body: MSG, files });
const byRule = (rs) => Object.fromEntries(rs.map((r) => [r.rule, r]));
const PLAN = c('p0', '[PRX-9] 계획: 무엇', ['docs/ai/progress.md']);
const TEST = c('a1', '[PRX-9] 테스트: 무엇', ['test/prx/PRX-9.test.ts']);
const IMPL = c('b2', '[PRX-9] server.ts: 무엇', ['src/proxy/server.ts']);
const FIX = c('e5', '[PRX-9] 테스트 수정(사용자 허용): 무엇', ['test/prx/PRX-9.test.ts']);
const tu = (progressText) => byRule(checkCommits({ id: 'PRX-9', commits: [PLAN, TEST, IMPL, FIX], docExists: true, laterCommits: [IMPL, FIX], progressText }))['test-unchanged'];

test('시각·기록 인자 없이 허용 수정만 있으면 지금처럼 ⚠ 허용됨, 진행 기록에 허용 줄이 없으면 ❌(긍정 전제)', () => {
  assert.deepEqual([tu('- e5 허용\n').ok, tu('').ok], ['warn', false]);
});

test('beforeReport 없이 보고서가 없으면 지금처럼 big-unit-report·big-unit-review ❌', () => {
  const r = byRule(checkBigUnit({ id: 'PRX', subnodes: [{ id: 'PRX-T', results: [] }], reportText: undefined, lastRun: undefined }));
  assert.deepEqual([r['big-unit-report'].ok, r['big-unit-review'].ok], [false, false]);
});
