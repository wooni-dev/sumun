// [INFRA-35] 회귀(구현 전에도 통과해야 정상): 실행기 낱말이나 test 경로 중 하나만 있는 정상 명령은 W30을 넓혀도 허용.
// (보기 전용 명령·묶음 A·C·E는 infra34-guard*.test.mjs가 본다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, decide, B, P } from './_infra26b-fixture.mjs';

function withRepo(fn) {
  const { repo, cleanup } = makeRepo();
  try {
    return fn(repo);
  } finally {
    cleanup();
  }
}
const notAllowed = (repo, cases) => cases.map(([t, i]) => [i.command, decide(repo, t, i)]).filter(([, v]) => v !== 'allow').map(([c]) => c);

test('실행기만 있는 정상 명령(스크립트·버전·검사기)은 허용', () => {
  withRepo((repo) => {
    const cases = [
      B('node scripts/check-method.mjs --id INFRA-35'),
      B('node scripts/probe/infra34-cases.mjs'),
      B('node --version'),
      B('bun --version'),
      P('node scripts/check-method.mjs --id INFRA-35 | Select-String "test-edits"'),
      B('npx tsc --noEmit -p .'),
    ];
    assert.deepEqual(notAllowed(repo, cases), []);
  });
});

test('test 경로만 있는 정상 명령(npm test·git·읽기)은 허용', () => {
  withRepo((repo) => {
    const cases = [
      B('npm test -- test/a.test.ts'),
      B('npm run test:red -- test/infra/x.test.mjs'),
      P('npm test -- test/a.test.ts 2>&1 | Select-String -Pattern "fail"'),
      B('git add test/a.test.ts'),
      B('git diff --stat -- test/'),
      B('ls test/infra'),
      B('wc -l test/a.test.ts'),
    ];
    assert.deepEqual(notAllowed(repo, cases), []);
  });
});
