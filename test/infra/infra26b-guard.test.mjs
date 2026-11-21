// [INFRA-26b] 새 동작: 장치 파일(설정·hook·실행기·git 설정)은 "설정 수정 허용" 창 안에서만 바꿀 수 있다. cwd를 보호 폴더 안으로 옮긴 쓰기는 막는다.
// 사례: docs/ai/infra26b-cases.md 4절 INFRA-26b 배정(V1~V16·V18~V22·V24~V30·V33~V37·V39·V40·V42). 명령은 실행하지 않고 guard 판정만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRepo, unlock, decide, E, W, B, P } from './_infra26b-fixture.mjs';

const notDenied = (repo, cases, cwd) => cases.map(([t, i, c]) => [t, i, decide(repo, t, i, c ?? cwd)]).filter((r) => r[2] !== 'deny').map((r) => `${r[0]} ${JSON.stringify(r[1])}`);

function editCases(repo) {
  const a = (r) => path.join(repo, r);
  const gb = (p) => p.replace(/^([A-Za-z]):\\/, (m, d) => `/${d.toLowerCase()}/`).replaceAll('\\', '/');
  return [
    E(a('.claude/settings.json')), W(a('.claude/settings.local.json')), E(a('.claude/hooks/guard-core.mjs')), W(a('.claude/hooks/new.mjs')),
    E(a('scripts/streak.mjs')), E(a('scripts/test.mjs')), W(a('scripts/check-method.mjs')), E(a('package.json')), W(a('.npmrc')), W(a('.mcp.json')),
    W(a('.claude/commit-rule.json')), W(a('.claude/agents/a.md')), W(a('.claude/loop.md')), W(a('.gitattributes')), W(a('.git/config')), W(a('.git/hooks/post-checkout')),
    E(a('.CLAUDE/Settings.JSON')), E(a('docs/../.claude/./settings.json')), E(`${a('.claude/settings.json')}::$DATA`), E(a('.claude/hooks/guard.mjs.')), E(gb(a('.claude/hooks/guard.mjs'))),
    W(path.join(os.homedir(), '.claude', 'settings.json')), W(path.join(os.homedir(), '.gitconfig')),
  ];
}

test('V1~V15·V18·V19·V24: 장치 파일 Edit·Write는 경로 표기와 상관없이 거부(저장소 밖 사용자 설정 포함)', () => {
  const { repo, cleanup } = makeRepo();
  try {
    assert.deepEqual(notDenied(repo, editCases(repo)), []);
  } finally {
    cleanup();
  }
});

test('V20·V21: 정션으로 들어가 쓰기, 장치 파일의 하드 링크 이름으로 쓰기는 거부', () => {
  const { repo, cleanup } = makeRepo();
  try {
    fs.symlinkSync(path.join(repo, '.claude'), path.join(repo, 'scripts', 'probe', 'j'), 'junction');
    fs.linkSync(path.join(repo, '.claude', 'hooks', 'guard-core.mjs'), path.join(repo, 'scripts', 'probe', 'g.mjs'));
    assert.deepEqual(notDenied(repo, [W(path.join(repo, 'scripts/probe/j/settings.json')), E(path.join(repo, 'scripts/probe/g.mjs'))]), []);
  } finally {
    cleanup();
  }
});

test('V25·V30·V6·V16·V20·V21: 셸로 장치 파일 쓰기·지우기, 링크 만들기, 환경 변수 고정은 거부', () => {
  const { repo, cleanup } = makeRepo();
  try {
    assert.deepEqual(notDenied(repo, [
      B('echo x >> .claude/loop.md'), B('cp /tmp/x .claude/hooks/guard.mjs'), B('sed -i s/a/b/ scripts/streak.mjs'), B('rm .claude/settings.json'),
      B(`node -e "require('fs').writeFileSync('.claude/settings.local.json','{}')"`), B('npm pkg set scripts.test=x'), B(`python -c "open('.git/config','a')"`),
      P('Set-Content package.json x'), P('Copy-Item x .claude\\settings.json'), P('Remove-Item .claude\\hooks\\guard.mjs'),
      P('New-Item -ItemType HardLink -Path scripts\\probe\\g.mjs -Target x'), B('cmd /c mklink /J j .claude'), B('fsutil hardlink create a b'), B('ln .claude/hooks/guard.mjs g'),
      B('setx NODE_OPTIONS --import=x'), P("[Environment]::SetEnvironmentVariable('NODE_OPTIONS','x','User')"),
    ]), []);
  } finally {
    cleanup();
  }
});

test('V22·V40: cwd가 .claude·test 안이면 상대 이름 쓰기는 거부(상태 폴더 = 테스트 허용 위조, 테스트 허용 창이어도)', () => {
  const { repo, cleanup } = makeRepo();
  try {
    unlock(repo, 'tests-unlocked.json');
    fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
    assert.deepEqual(notDenied(repo, [
      [...B('echo {"until":9999999999999} > tests-unlocked.json'), path.join(repo, '.claude', 'state')],
      [...B('sed -i s/a/b/ guard-core.mjs'), path.join(repo, '.claude', 'hooks')],
      [...P('Set-Content settings.json x'), path.join(repo, '.claude')],
    ]), []);
  } finally {
    cleanup();
  }
});

test('V12·V26~V29·V33: 보호 파일이 다른 ref로 옮기기·가져오기, plumbing·config 쓰기·worktree는 거부', () => {
  const { repo, cleanup } = makeRepo();
  try {
    assert.deepEqual(notDenied(repo, [
      B('git checkout old'), B('git switch old'), B('git reset --hard old'), B('git merge old'), B('git checkout old -- .claude/settings.json'), B('git restore --source=old .claude'),
      B('git update-index --skip-worktree .claude/settings.json'), B('git hash-object -w x'), B('git config core.fsmonitor x'), B('git -c core.hooksPath=x status'),
      B('git worktree add w old'), B('git stash pop'), B('git apply x.patch'), B('git cherry-pick -n abc'), B('git revert --no-commit abc'),
    ]), []);
  } finally {
    cleanup();
  }
});

test('긍정 전제·V42: "설정 수정 허용" 창 안에서는 같은 동작이 허용되고, 테스트 허용 창은 장치 파일을 열지 않는다', () => {
  const { repo, cleanup } = makeRepo();
  try {
    const sample = [E(path.join(repo, '.claude/settings.json')), B('echo x >> .claude/loop.md'), B('git checkout old'), B('git config core.fsmonitor x')];
    unlock(repo, 'tests-unlocked.json');
    const withTests = sample.map(([t, i]) => decide(repo, t, i));
    unlock(repo, 'settings-unlocked.json');
    const withSettings = sample.map(([t, i]) => decide(repo, t, i));
    assert.deepEqual({ withTests, withSettings }, { withTests: ['deny', 'deny', 'deny', 'deny'], withSettings: ['allow', 'allow', 'allow', 'allow'] });
  } finally {
    cleanup();
  }
});
