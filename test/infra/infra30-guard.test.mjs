// [INFRA-30] 새 동작(guard): 자가 허용(tests-self-unlocked.json)은 Edit/Write 도구로 목록 파일만 연다. 셸 테스트 쓰기는 자가 허용으로 열리지 않는다.
// 잠금 판정은 경로 대소문자를 무시하고(상태 폴더·test/), scripts/self-unlock.mjs는 장치 파일이다.
// 사례: docs/ai/infra30-cases.md W1·W6·W18·W23·W44(W16·W21 셸 쓰기 거부는 지금도 통과 — infra30-regression). 명령은 실행하지 않고 guard 판정만 본다(INFRA-26b 고정물).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, decide, E, W, B, P } from './_infra26b-fixture.mjs';

function withRepo(fn) {
  const { repo, cleanup } = makeRepo();
  try {
    fs.writeFileSync(path.join(repo, 'test', 'b.test.ts'), '// b\n');
    execFileSync('git', ['-C', repo, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'b'], { stdio: 'ignore' });
    return fn(repo);
  } finally {
    cleanup();
  }
}
function selfUnlock(repo, files) {
  fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'state', 'tests-self-unlocked.json'), JSON.stringify({ until: Date.now() + 10 * 60_000, node: 'X-1', files, record: 'docs/ai/self-unlock/r.md', recordCommit: 'abc' }));
}
const a = (repo, r) => path.join(repo, r);

test('W23·W44: 자가 허용 중 목록 파일은 Edit/Write 허용, 목록 밖 커밋된 테스트는 거부', () => {
  withRepo((repo) => {
    selfUnlock(repo, ['test/a.test.ts']);
    assert.deepEqual(
      [decide(repo, ...E(a(repo, 'test/a.test.ts'))), decide(repo, ...W(a(repo, 'test/a.test.ts'))), decide(repo, ...E(a(repo, 'test/b.test.ts')))],
      ['allow', 'allow', 'deny'],
    );
  });
});

test('W1·W18: 잠금 중 대소문자를 바꾼 상태 폴더 쓰기와 커밋된 테스트 Edit은 거부', () => {
  withRepo((repo) => {
    const got = [W(a(repo, '.CLAUDE/State/tests-unlocked.json')), W(a(repo, '.claude/STATE/test-streak.json')), E(a(repo, 'TEST/a.test.ts')), E(a(repo, 'Test/b.test.ts'))].map(([t, i]) => decide(repo, t, i));
    assert.deepEqual(got, ['deny', 'deny', 'deny', 'deny']);
  });
});

test('W1·W18: 자가 허용 중에도 목록 파일의 대소문자 변형 경로는 목록 밖 파일과 같게 판정 — 목록 파일 변형은 허용, 다른 파일 변형은 거부', () => {
  withRepo((repo) => {
    selfUnlock(repo, ['test/a.test.ts']);
    assert.deepEqual([decide(repo, ...E(a(repo, 'TEST/A.test.ts'))), decide(repo, ...E(a(repo, 'TEST/b.test.ts')))], ['allow', 'deny']);
  });
});

test('W6: scripts/self-unlock.mjs는 장치 파일 — 설정 수정 허용 없이 Edit·셸 쓰기 거부', () => {
  withRepo((repo) => {
    const got = [E(a(repo, 'scripts/self-unlock.mjs')), W(a(repo, 'Scripts/Self-Unlock.mjs')), B('sed -i s/2/99/ scripts/self-unlock.mjs'), P('Set-Content scripts\\self-unlock.mjs x')].map(([t, i]) => decide(repo, t, i));
    assert.deepEqual(got, ['deny', 'deny', 'deny', 'deny']);
  });
});
