// [INFRA-30] 회귀(구현 전에도 통과해야 정상 — red 대상 아님, O9): 사용자 허용은 그대로 모든 테스트를 열고, 잠금은 그대로 막고,
// 사용자 허용 커밋 판정(O88)과 "자가 허용 기록에만 맞는 (사용자 허용 커밋은 확인 필요"(W38)는 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, unlock, decide, E, B, P } from './_infra26b-fixture.mjs';
import { checkCommits } from '../../scripts/check-method.mjs';

test('사용자 허용(tests-unlocked.json) 중에는 커밋된 테스트 Edit 허용, 잠금 중에는 거부(긍정 전제)', () => {
  const { repo, cleanup } = makeRepo();
  try {
    const locked = decide(repo, ...E(path.join(repo, 'test/a.test.ts')));
    unlock(repo, 'tests-unlocked.json');
    const open = decide(repo, ...E(path.join(repo, 'test/a.test.ts')));
    assert.deepEqual([locked, open], ['deny', 'allow']);
  } finally {
    cleanup();
  }
});

test('W16·W21: 자가 허용 상태 파일이 있어도 셸로 테스트 쓰기(목록 파일 포함)·이름 바꾸기는 거부', () => {
  const { repo, cleanup } = makeRepo();
  try {
    fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'state', 'tests-self-unlocked.json'), JSON.stringify({ until: Date.now() + 10 * 60_000, node: 'X-1', files: ['test/a.test.ts'] }));
    const got = [B('sed -i s/a/b/ test/a.test.ts'), B('echo x > test/b.test.ts'), B('git mv test/a.test.ts test/a2.test.ts'), P('Set-Content test\\a.test.ts x')].map(([t, i]) => decide(repo, t, i));
    assert.deepEqual(got, ['deny', 'deny', 'deny', 'deny']);
  } finally {
    cleanup();
  }
});

const MSG = '- 왜: 이유\n- 검증: 결과';
const c = (hash, subject, files, time) => ({ hash, subject, body: MSG, files, time });
const MIN = 60 * 1000;
const T0 = 1_900_000_000_000;
const F = 'test/prx/PRX-9.test.ts';
const base = [c('p0', '[PRX-9] 계획: 무엇', ['docs/ai/progress.md']), c('a1', '[PRX-9] 테스트: 무엇', [F])];
const tu = (fix, log) =>
  checkCommits({ id: 'PRX-9', commits: [...base, fix], docExists: true, laterCommits: [fix], progressText: `- ${fix.hash} 허용\n`, unlockLog: log, unlockLogSince: T0 - 60 * MIN }).find((r) => r.rule === 'test-unchanged');

test('O88 그대로: 사용자 unlock 30분 안의 (사용자 허용 커밋은 warn, W38: 자가 허용 기록에만 맞으면 check', () => {
  const fix = c('e5', '[PRX-9] 테스트 수정(사용자 허용): 무엇', [F], T0 + 5 * MIN);
  const user = tu(fix, [{ kind: 'unlock', at: T0, prompt: '테스트 수정 허용' }]);
  const self = tu(fix, [{ kind: 'self-unlock', at: T0, node: 'PRX-9', files: [F], record: 'docs/ai/self-unlock/r.md' }]);
  assert.deepEqual([user.ok, self.ok], ['warn', 'check'], `${user.detail}\n${self.detail}`);
});
