// [INFRA-20] 회귀(구현 전에도 통과해야 정상, O9): 정상 상태의 판정은 그대로 — 사례 docs/ai/infra20-cases.md Y1·Y4.
// 기존 hook·커밋·브랜치 테스트(hooks*.test.mjs, commit-*.test.mjs)도 Y1의 회귀다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, guard, bash, edit, T } from './_guard-recovery-fixture.mjs';

test('Y4: 정상 상태의 허용은 그대로 허용(출력 없음), 거부는 평소 사유', () => {
  const { repo, cleanup } = makeRepo();
  try {
    assert.equal(guard(repo, bash('ls')).decision, 'allow');
    // [INFRA-26b] 원래 "정상 상태 scripts/streak.mjs Edit 허용" — 장치 파일이라 "설정 수정 허용" 창 안에서만(docs/ai/infra26b-cases.md V4)
    assert.equal(guard(repo, edit(repo, 'scripts/streak.mjs')).decision, 'deny');
    fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'state', 'settings-unlocked.json'), JSON.stringify({ until: Date.now() + 600_000 }));
    assert.equal(guard(repo, edit(repo, 'scripts/streak.mjs')).decision, 'allow', '긍정 전제: 설정 허용 창이면 허용');
    const r = guard(repo, edit(repo, `${T}/a.test.ts`));
    assert.equal(r.decision, 'deny');
    assert.match(r.reason, /커밋된 테스트 파일/);
  } finally {
    cleanup();
  }
});
