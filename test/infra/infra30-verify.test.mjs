// [INFRA-30] 새 동작(verify-tests): 자가 허용 중에는 목록 파일의 변경은 두고, 목록 밖 커밋된 테스트 변경만 HEAD로 되돌리고 block한다.
// 사례: docs/ai/infra30-cases.md W16·W44. 실행 뒤 hook을 실제 프로세스로 실행한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOOK = path.resolve(import.meta.dirname, '../../.claude/hooks/verify-tests.mjs');

function withRepo(fn) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-i30v-')));
  const git = (...x) => execFileSync('git', ['-C', repo, ...x], { stdio: 'ignore' });
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'core.autocrlf', 'false');
    fs.mkdirSync(path.join(repo, 'test'));
    for (const f of ['a', 'b']) fs.writeFileSync(path.join(repo, 'test', `${f}.test.ts`), `// ${f}\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'fixture');
    fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'state', 'tests-self-unlocked.json'), JSON.stringify({ until: Date.now() + 10 * 60_000, node: 'X-1', files: ['test/a.test.ts'], record: 'docs/ai/self-unlock/r.md', recordCommit: 'abc' }));
    return fn(repo);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}
const run = (repo) => {
  const r = spawnSync('node', [HOOK], { input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'x' } }), env: { ...process.env, CLAUDE_PROJECT_DIR: repo }, encoding: 'utf8' });
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const read = (repo, f) => fs.readFileSync(path.join(repo, 'test', f), 'utf8');

test('W16·W44: 자가 허용 중 목록 밖 테스트 변경은 되돌리고 block, 목록 파일 변경은 그대로', () => {
  withRepo((repo) => {
    fs.writeFileSync(path.join(repo, 'test', 'a.test.ts'), '// a 고침\n');
    fs.writeFileSync(path.join(repo, 'test', 'b.test.ts'), '// b 몰래\n');
    const out = run(repo);
    assert.deepEqual([read(repo, 'a.test.ts'), read(repo, 'b.test.ts'), out?.decision, /b\.test\.ts/.test(out?.reason ?? ''), /a\.test\.ts/.test(out?.reason ?? '')], ['// a 고침\n', '// b\n', 'block', true, false]);
  });
});

test('W16: 자가 허용 중 목록 파일만 바뀌었으면 block 없이 그대로', () => {
  withRepo((repo) => {
    fs.writeFileSync(path.join(repo, 'test', 'a.test.ts'), '// a 고침\n');
    const out = run(repo);
    assert.deepEqual([read(repo, 'a.test.ts'), out?.decision ?? null], ['// a 고침\n', null]);
  });
});
