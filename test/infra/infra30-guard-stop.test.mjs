// [INFRA-30] 새 동작(guard): 멈춤(같은 테스트 3회 연속 실패) 중에도 자가 해제 기록(docs/ai/self-unlock/<이름>.md)은 Edit/Write로 쓸 수 있다.
// 그 밖의 파일은 지금처럼 progress.md만(긍정 전제와 짝 — O30). 사례: docs/ai/infra30-cases.md 1절(멈춤 해제 기록), W35.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, decide, W, E } from './_infra26b-fixture.mjs';

test('멈춤 중: 자가 해제 기록(docs/ai/self-unlock/*.md) 쓰기는 허용, 하위 폴더·다른 문서·src는 거부', () => {
  const { repo, cleanup } = makeRepo();
  try {
    fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'state', 'test-streak.json'), JSON.stringify({ counts: { 'test/a.test.ts::t1': 3 } }));
    const got = [
      W(path.join(repo, 'docs/ai/self-unlock/s1.md')),
      W(path.join(repo, 'docs/ai/self-unlock/x/s2.md')),
      W(path.join(repo, 'docs/ai/self-unlock/s3.txt')),
      E(path.join(repo, 'docs/a.md')),
      E(path.join(repo, 'src/x.rs')),
    ].map(([t, i]) => decide(repo, t, i));
    assert.deepEqual(got, ['allow', 'deny', 'deny', 'deny', 'deny']);
  } finally {
    cleanup();
  }
});
