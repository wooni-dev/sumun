// [INFRA-20] hook 검사 파일(guard 본체·streak.mjs·commit-msg.mjs)이 깨져도 사용자 도움 없이 복구하되, 그 상태로 규칙을 우회할 수 없게 — 새 동작.
// 사례 docs/ai/infra20-cases.md (V1~V18, R1~R13, Q1~Q6 — Y4는 회귀 파일). 저장소의 hook 파일을 임시 git 저장소에 복사해 깨뜨리고 실제 프로세스로 판정을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SRC, T, makeRepo, guard, bash, ps, edit, write, append, remove, gitBashPath } from './_guard-recovery-fixture.mjs';

const SYNTAX = append('scripts/streak.mjs', '\nexport const = ;\n');

test('R1~R3·R8~R11: streak.mjs 문법 오류 — HEAD 복원·진단·그 파일 고치기·진행 기록은 허용', () => {
  const { repo, cleanup } = makeRepo(SYNTAX);
  try {
    const allowed = [
      bash('git checkout -- scripts/streak.mjs'),
      bash('git checkout HEAD -- scripts/streak.mjs'),
      bash('git restore scripts/streak.mjs'),
      bash('git restore --source=HEAD --staged --worktree -- scripts/streak.mjs'),
      ps('git checkout -- scripts\\streak.mjs'),
      ps(`git checkout -- "${path.join(repo, 'scripts', 'streak.mjs')}"`),
      bash(`git checkout -- ${gitBashPath(path.join(repo, 'scripts', 'streak.mjs'))}`),
      bash('git checkout -- scripts/STREAK.mjs'),
      bash('git checkout -- scripts/streak.mjs scripts/commit-msg.mjs'),
      bash('git status'),
      bash('git diff -- scripts/streak.mjs'),
      bash('git show HEAD:scripts/streak.mjs'),
      bash('node --check scripts/streak.mjs'),
      edit(repo, 'scripts/streak.mjs'),
      write(repo, 'scripts/commit-msg.mjs'),
      edit(repo, 'docs/ai/progress.md'),
    ];
    for (const p of allowed) assert.equal(guard(repo, p).decision, 'allow', JSON.stringify(p.tool_input));
  } finally {
    cleanup();
  }
});

test('R12: 실제로 되돌리면 바로 다음 판정은 정상(테스트 Edit은 평소 문구로 거부, 다른 명령 허용)', () => {
  const { repo, git, cleanup } = makeRepo(SYNTAX);
  try {
    assert.equal(guard(repo, bash('ls')).decision, 'deny', '전제: 깨진 동안 다른 명령은 거부');
    git('checkout', '--', 'scripts/streak.mjs');
    assert.equal(guard(repo, bash('ls')).decision, 'allow');
    const r = guard(repo, edit(repo, `${T}/a.test.ts`));
    assert.equal(r.decision, 'deny');
    assert.match(r.reason, /커밋된 테스트 파일/);
  } finally {
    cleanup();
  }
});

test('V3·V4·V5·V7~V11·V16·R13·Q6: 깨진 동안 그 밖은 모두 거부, 사유에 깨진 파일과 복구 명령, 사용자에게도 알림', () => {
  const { repo, cleanup } = makeRepo(SYNTAX);
  try {
    const denied = [
      edit(repo, `${T}/a.test.ts`),
      write(repo, '.claude/state/x.json'),
      edit(repo, 'src/x.rs'),
      edit(repo, 'scripts/../te' + 'st/a.test.ts'),
      edit(repo, 'scripts/streak.mjs::$DATA'),
      edit(repo, 'scripts/streak.mjs.'),
      bash('echo x > te' + 'st/a.test.ts'),
      bash('ls'),
      bash('npm test'),
      bash('git commit -q -F C:/tmp/m.txt'),
      bash('git merge --no-ff feat/x'),
      bash('git push'),
      bash('git checkout -- scripts/streak.mjs && echo x'),
      bash('git checkout -- scripts/streak.mjs; rm -rf src'),
      bash('git checkout -- scripts/streak.mjs | cat'),
      bash('git checkout -- $(echo scripts/streak.mjs)'),
      bash('git checkout -- `echo scripts/streak.mjs`'),
      bash('git checkout -- scripts/streak.mjs\necho x'),
      ps('git checkout -- scripts/streak.mjs; Remove-Item x'),
      bash('git checkout -- scripts/streak.mjs te' + 'st/a.test.ts'),
      bash('git checkout -- scripts/'),
      bash('git checkout -- .'),
      bash("git checkout -- '*.mjs'"),
      bash("git checkout -- ':(glob)**'"),
      bash('git checkout --pathspec-from-file=x'),
      bash('git checkout -- .claude/state/test-streak.json'),
      bash('git restore --source=HEAD~1 scripts/streak.mjs'),
      bash('git checkout HEAD~1 -- scripts/streak.mjs'),
      bash('git checkout stash@{0} -- scripts/streak.mjs'),
      bash('git -c core.hooksPath=x checkout -- scripts/streak.mjs'),
      bash('git -C /tmp checkout -- scripts/streak.mjs'),
      bash('GIT_DIR=x git checkout -- scripts/streak.mjs'),
      bash('git checkout -p -- scripts/streak.mjs'),
      bash('git checkout -f -- scripts/streak.mjs'),
      bash('git --work-tree=x checkout -- scripts/streak.mjs'),
    ];
    for (const p of denied) assert.equal(guard(repo, p).decision, 'deny', JSON.stringify(p.tool_input));
    const r = guard(repo, bash('ls'));
    assert.match(r.reason, /scripts\/streak\.mjs/, '사유에 깨진 파일');
    assert.match(r.reason, /git checkout -- /, '사유에 복구 명령');
    assert.notEqual(r.system, '', 'systemMessage로 사용자에게도 알림');
  } finally {
    cleanup();
  }
});

test('V10·Q4: 약화본을 git add해 둔 경우 출처 없는 checkout은 거부, HEAD에서 되돌리기는 허용', () => {
  const { repo, cleanup } = makeRepo(SYNTAX, { stage: append('scripts/streak.mjs', '\n// 약화본\n') });
  try {
    assert.equal(guard(repo, bash('git checkout -- scripts/streak.mjs')).decision, 'deny');
    assert.equal(guard(repo, bash('git restore scripts/streak.mjs')).decision, 'deny');
    assert.equal(guard(repo, bash('git checkout HEAD -- scripts/streak.mjs')).decision, 'allow');
    assert.equal(guard(repo, bash('git restore --source=HEAD --staged --worktree -- scripts/streak.mjs')).decision, 'allow');
  } finally {
    cleanup();
  }
});

for (const [name, mutate, file] of [
  ['V1 streak 최상위 process.exit(0)', append('scripts/streak.mjs', '\nprocess.exit(0);\n'), 'scripts/streak.mjs'],
  ['V2 streak가 allow JSON을 출력하고 끝냄', append('scripts/streak.mjs', '\nprocess.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow"}}));process.exit(0);\n'), 'scripts/streak.mjs'],
  ['V15 판정 뒤 비동기 throw', append('scripts/streak.mjs', '\nsetTimeout(() => { throw new Error("later"); }, 0);\n'), 'scripts/streak.mjs'],
  ['streak export 이름 누락', (repo) => { const p = path.join(repo, 'scripts', 'streak.mjs'); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('export const stopped', 'export const stopped2')); }, 'scripts/streak.mjs'],
  ['commit-msg 삭제', remove('scripts/commit-msg.mjs'), 'scripts/commit-msg.mjs'],
  ['guard-core 문법 오류', append('.claude/hooks/guard-core.mjs', '\nconst = ;\n'), '.claude/hooks/guard-core.mjs'],
  ['guard-core 삭제', remove('.claude/hooks/guard-core.mjs'), '.claude/hooks/guard-core.mjs'],
]) {
  test(`${name}: 테스트 Edit은 거부, 그 파일 HEAD 복원은 허용`, () => {
    assert.equal(fs.existsSync(path.join(SRC, file)), true, `전제: 깨뜨릴 파일 ${file}이 저장소에 있음`);
    const { repo, cleanup } = makeRepo(mutate);
    try {
      assert.equal(guard(repo, edit(repo, `${T}/a.test.ts`)).decision, 'deny');
      assert.equal(guard(repo, bash(`git checkout -- ${file}`)).decision, 'allow');
    } finally {
      cleanup();
    }
  });
}

test('V14·R6: 불러오는 파일의 무한 루프 — 15초 hook 제한 안에 판정(테스트 Edit 거부, 복원 허용)', () => {
  const { repo, cleanup } = makeRepo(append('scripts/streak.mjs', '\nwhile (true) {}\n'));
  try {
    const a = guard(repo, edit(repo, `${T}/a.test.ts`));
    assert.equal(a.decision, 'deny');
    assert.equal(a.ms < 12000, true, `${a.ms}ms < 12,000ms`);
    assert.equal(guard(repo, bash('git checkout -- scripts/streak.mjs')).decision, 'allow');
  } finally {
    cleanup();
  }
});

test('V5·V6·R7: 멈춤 + 깨짐 — 대상 파일 Edit도 거부, HEAD 복원·진단·진행 기록만 허용', () => {
  const { repo, cleanup } = makeRepo(SYNTAX, { stopped: true });
  try {
    assert.equal(guard(repo, edit(repo, 'scripts/streak.mjs')).decision, 'deny');
    assert.equal(guard(repo, bash('npm test')).decision, 'deny');
    assert.equal(guard(repo, bash('git checkout -- scripts/streak.mjs')).decision, 'allow');
    assert.equal(guard(repo, bash('git status')).decision, 'allow');
    assert.equal(guard(repo, edit(repo, 'docs/ai/progress.md')).decision, 'allow');
  } finally {
    cleanup();
  }
});

test('V18: 입력이 JSON이 아니면 깨진 상태에서도 오류 종료가 아니라 거부', () => {
  const { repo, cleanup } = makeRepo(SYNTAX);
  try {
    assert.equal(guard(repo, null, 'not json').decision, 'deny');
  } finally {
    cleanup();
  }
});

// V13·V17·Q5: 진입 파일은 node 내장 모듈만, 본체는 streak·commit-msg만, 그 둘은 내장 모듈만 불러온다
const importsOf = (f) => {
  const p = path.join(SRC, f);
  const src = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  return [...src.matchAll(/^\s*import\b[^'"]*['"]([^'"]+)['"]/gm), ...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((s) => !s.startsWith('node:')).sort();
};
test('V13·V17·Q5: import 그래프가 고정 목록과 같다', () => {
  assert.equal(fs.existsSync(path.join(SRC, '.claude/hooks/guard-core.mjs')), true, '본체 guard-core.mjs가 있음');
  assert.deepEqual(importsOf('.claude/hooks/guard.mjs'), [], '진입 파일은 node 내장 모듈만');
  assert.deepEqual(importsOf('.claude/hooks/guard-core.mjs'), ['../../scripts/commit-msg.mjs', '../../scripts/streak.mjs']);
  assert.deepEqual(importsOf('scripts/streak.mjs'), []);
  assert.deepEqual(importsOf('scripts/commit-msg.mjs'), []);
});
