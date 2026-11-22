// [INFRA-32] 새 동작(guard): 셈(npm test) 밖에서 테스트를 직접 실행하는 명령은 늘 거부(W30), 멈춤 중에는 셸 쓰기 명령도 거부(W34).
// 사례: docs/ai/infra30-cases.md W30·W34. 명령은 실행하지 않고 판정만 본다(INFRA-26b 고정물).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, decide, B, P } from './_infra26b-fixture.mjs';

function withRepo(fn) {
  const { repo, cleanup } = makeRepo();
  try {
    return fn(repo);
  } finally {
    cleanup();
  }
}
const stop = (repo) => {
  fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'state', 'test-streak.json'), JSON.stringify({ counts: { 'test/a.test.ts::t1': 3 } }));
};
const not = (repo, cases, want) => cases.map(([t, i]) => [i.command, decide(repo, t, i)]).filter(([, v]) => v !== want).map(([c]) => c);

test('W30: 테스트 파일을 node --test·node·tsx·ts-node·npx tsx로 직접 실행하면 거부, npm test·test:red·실측 스크립트·git은 허용', () => {
  withRepo((repo) => {
    const denied = [
      B('node --test test/a.test.ts'),
      B('node --test-reporter=spec --test test/a.test.ts'),
      B('node test/a.test.ts'),
      B('npx tsx test/a.test.ts'),
      B('tsx ./test/a.test.ts'),
      P('node --import tsx test\\a.test.ts'),
    ];
    const allowed = [B('npm test -- test/a.test.ts'), B('npm run test:red -- test/a.test.ts'), B('node scripts/probe/x.mjs'), B('git log -- test/a.test.ts')];
    assert.deepEqual([not(repo, denied, 'deny'), not(repo, allowed, 'allow')], [[], []]);
  });
});

test('W34: 멈춤 중 셸 쓰기(sed -i·리다이렉트·node -e writeFileSync·perl·Set-Content)는 거부, 읽기·git 상태 보기는 허용, 멈춤이 아니면 쓰기 허용', () => {
  withRepo((repo) => {
    const free = decide(repo, ...B('echo x > src/x.rs'));
    stop(repo);
    const denied = [B('sed -i s/a/b/ src/x.rs'), B('echo x > src/x.rs'), B(`node -e "require('fs').writeFileSync('src/x.rs','')"`), B('perl -pi -e s/a/b/ src/x.rs'), P('Set-Content src\\x.rs x')];
    const allowed = [B('git status'), B('git log --oneline -3'), B('cat src/x.rs')];
    assert.deepEqual([free, not(repo, denied, 'deny'), not(repo, allowed, 'allow')], ['allow', [], []]);
  });
});
