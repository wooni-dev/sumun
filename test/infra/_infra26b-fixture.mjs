// [INFRA-26b] 테스트 도우미: 장치 파일이 있는 임시 git 저장소(main + 보호 파일이 다른 브랜치 old + 같은 브랜치 same)를 만들고,
// guard.mjs에 도구 입력(cwd 포함)을 넣어 판정만 본다(명령은 실행하지 않음). 허용 창은 상태 파일을 직접 만들어 흉내 낸다.
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GUARD = path.resolve(import.meta.dirname, '../../.claude/hooks/guard.mjs');

export function makeRepo() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-i26b-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  for (const f of ['.claude/settings.json', '.claude/hooks/guard-core.mjs', '.claude/hooks/guard.mjs', 'scripts/streak.mjs', 'scripts/test.mjs', 'package.json', 'docs/a.md', 'test/a.test.ts', 'src/x.rs']) put(f, `// ${f}\n`);
  fs.mkdirSync(path.join(repo, 'scripts', 'probe'), { recursive: true });
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  git('branch', 'same');
  git('checkout', '-q', '-b', 'old');
  put('.claude/settings.json', '{"hooks":{}}\n');
  git('commit', '-q', '-am', 'old settings');
  git('checkout', '-q', 'main');
  return { repo, cleanup: () => fs.rmSync(repo, { recursive: true, force: true }) };
}

export function unlock(repo, name) {
  fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'state', name), JSON.stringify({ until: Date.now() + 10 * 60_000 }));
}

// tool_input: { file_path } 또는 { command }. cwd를 주면 hook 입력의 cwd로
export function decide(repo, tool_name, tool_input, cwd = repo) {
  const r = spawnSync('node', [GUARD], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`guard.mjs 비정상 종료 (${r.status}): ${r.stderr}`);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision ?? 'allow' : 'allow';
}

export const E = (p) => ['Edit', { file_path: p, old_string: 'a', new_string: 'b' }];
export const W = (p) => ['Write', { file_path: p, content: 'x' }];
export const B = (command) => ['Bash', { command }];
export const P = (command) => ['PowerShell', { command }];
