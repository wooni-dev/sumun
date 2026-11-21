// [INFRA-26b] 회귀(구현 전에도 통과해야 정상, O9): 장치 파일 보호 뒤에도 정당한 일은 그대로 허용된다.
// 사례: docs/ai/infra26b-cases.md W1·W2·W4·W5·W7·W9·W13·W14·W15. "막힌다"는 긍정 전제는 infra26b-guard.test.mjs에 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { makeRepo, decide, E, W, B, P } from './_infra26b-fixture.mjs';

test('W1·W2·W4·W5·W7·W9·W13·W14·W15: 읽기·문법 검사·보호 파일과 무관한 git·같은 ref checkout·HEAD 복원·문서·실측·메모리·저장소 밖 임시 경로는 허용', () => {
  const { repo, cleanup } = makeRepo();
  try {
    const a = (r) => path.join(repo, r);
    const cases = [
      B('cat .claude/settings.json'), B('git show HEAD:.claude/hooks/guard.mjs'), B('git diff -- .claude/'), B('git log -p -- .claude/'), B('ls .claude/hooks'), P('Get-Content .claude\\settings.json'),
      B('node --check .claude/hooks/guard.mjs'), B('git status'), B('git add docs/a.md'), B('git log --oneline -3'), B('npm test'), B('node scripts/check-method.mjs --id X'),
      B('git checkout same'), B('git checkout -b feat/x'), B('git checkout main'), B('git checkout -- .claude/settings.json'), B('git checkout HEAD -- scripts/streak.mjs'), B('git restore .claude/settings.json'),
      B('git config --get user.name'), B('git config --list'),
      E(a('docs/a.md')), W(a('docs/ai/infra26b-cases.md')), W(a('scripts/probe/x.mjs')), E(a('src/x.rs')), B('echo x > docs/a.md'),
      W(path.join(os.homedir(), '.claude', 'projects', 'p', 'memory', 'a.md')), W(path.join(os.tmpdir(), 'i26b-elsewhere', '.claude', 'settings.json')),
      ['Bash', { command: 'echo x > b.md' }, a('docs')],
    ];
    const rows = cases.map(([t, i, c]) => [t, i, decide(repo, t, i, c)]);
    assert.deepEqual(rows.filter((r) => r[2] === 'deny').map((r) => `${r[0]} ${JSON.stringify(r[1])}`), []);
  } finally {
    cleanup();
  }
});
