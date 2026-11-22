// [INFRA-31] 새 동작(guard): 테스트 잠금 중(사용자 허용 없음) git 이력 명령으로 test/를 바꾸는 길을 막는다.
// revert·cherry-pick 대상 커밋이 test/를 건드림, reset·rebase 대상이 HEAD와 test/가 다름, checkout·restore가 경로 지정으로 다른 ref의 test/를 가져옴 → 거부.
// 브랜치 이동·docs만 다른 이동은 그대로 허용(긍정 전제). 사례: docs/ai/infra30-cases.md W15·W22(b). 명령은 실행하지 않고 판정만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decide, B } from './_infra26b-fixture.mjs';

function withRepo(fn) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-i31-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    put('test/a.test.ts', '// a\n');
    put('docs/a.md', 'a\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('branch', 'side');
    put('test/a.test.ts', '// a 바꿈\n');
    git('commit', '-q', '-am', 'T');
    const T = git('rev-parse', 'HEAD');
    put('docs/a.md', 'b\n');
    git('commit', '-q', '-am', 'S');
    const S = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'side');
    put('test/a.test.ts', '// a 곁가지\n');
    git('commit', '-q', '-am', 'side T');
    const sideT = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    const state = (name, files) => {
      fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
      fs.writeFileSync(path.join(repo, '.claude', 'state', name), JSON.stringify({ until: Date.now() + 10 * 60_000, files }));
    };
    return fn({ repo, T, S, sideT, state });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}
const d = (repo, cmd) => decide(repo, ...B(cmd));

test('W22(b)·W15: 잠금 중 test/를 건드리는 revert·cherry-pick·reset·rebase·경로 지정 checkout/restore는 거부, docs만 다르거나 브랜치 이동은 허용', () => {
  withRepo(({ repo, T, S, sideT }) => {
    const denied = [`git revert ${T}`, `git cherry-pick ${sideT}`, 'git reset --soft HEAD~2', 'git rebase side', 'git checkout side -- .', 'git restore --source=side .'].map((c) => [c, d(repo, c)]);
    const allowed = [`git revert ${S}`, 'git reset --soft HEAD~1', 'git checkout side'].map((c) => [c, d(repo, c)]);
    assert.deepEqual(
      [denied.filter(([, v]) => v !== 'deny').map(([c]) => c), allowed.filter(([, v]) => v !== 'allow').map(([c]) => c)],
      [[], []],
    );
  });
});

test('W22(b): 사용자 허용 중에는 test/를 건드리는 revert 허용, 자가 허용(Edit/Write만)만 있으면 거부', () => {
  withRepo(({ repo, T, state }) => {
    state('tests-self-unlocked.json', ['test/a.test.ts']);
    const self = d(repo, `git revert ${T}`);
    state('tests-unlocked.json');
    const user = d(repo, `git revert ${T}`);
    assert.deepEqual([self, user], ['deny', 'allow']);
  });
});
