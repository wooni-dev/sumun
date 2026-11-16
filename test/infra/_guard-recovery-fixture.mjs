// [INFRA-20] guard 복구 테스트 도우미: 저장소의 hook 파일을 임시 git 저장소에 복사하고(깨뜨리고) 실제 프로세스로 판정을 본다.
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SRC = path.resolve(import.meta.dirname, '../..');
export const T = 'te' + 'st';
const FILES = ['.claude/hooks/guard.mjs', '.claude/hooks/guard-core.mjs', 'scripts/streak.mjs', 'scripts/commit-msg.mjs'];

export function makeRepo(mutate, { stopped = false, stage } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'infra20-'));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  for (const f of FILES) {
    const from = path.join(SRC, f);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.copyFileSync(from, path.join(repo, f));
  }
  fs.mkdirSync(path.join(repo, T));
  fs.writeFileSync(path.join(repo, T, 'a.test.ts'), '// committed\n');
  fs.mkdirSync(path.join(repo, 'docs', 'ai'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'ai', 'progress.md'), '# p\n');
  git('init', '-q');
  git('config', 'user.email', 'x@example.com');
  git('config', 'user.name', 'x');
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  if (stage) {
    stage(repo);
    git('add', '.');
  }
  mutate?.(repo);
  if (stopped) {
    fs.mkdirSync(path.join(repo, '.claude', 'state'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'state', 'test-streak.json'), JSON.stringify({ counts: { 'x::y': 3 } }));
  }
  return { repo, git, cleanup: () => fs.rmSync(repo, { recursive: true, force: true }) };
}

// 판정: allow(출력 없음) / deny / error(종료 코드가 0이 아님) / bad-output + 사유·systemMessage·걸린 시간
export function guard(repo, payload, raw) {
  const t0 = Date.now();
  const r = spawnSync('node', [path.join(repo, '.claude', 'hooks', 'guard.mjs')], {
    input: raw ?? JSON.stringify({ hook_event_name: 'PreToolUse', cwd: repo, ...payload }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: 'utf8',
    timeout: 30000,
  });
  const ms = Date.now() - t0;
  if (r.status !== 0) return { decision: 'error', ms, stderr: r.stderr };
  if (!r.stdout.trim()) return { decision: 'allow', ms };
  let j;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    return { decision: 'bad-output', ms, stdout: r.stdout };
  }
  return { decision: j.hookSpecificOutput?.permissionDecision ?? 'bad-output', reason: j.hookSpecificOutput?.permissionDecisionReason ?? '', system: j.systemMessage ?? '', ms };
}

export const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
export const ps = (command) => ({ tool_name: 'PowerShell', tool_input: { command } });
export const edit = (repo, f) => ({ tool_name: 'Edit', tool_input: { file_path: path.join(repo, f), old_string: 'a', new_string: 'b' } });
export const write = (repo, f) => ({ tool_name: 'Write', tool_input: { file_path: path.join(repo, f), content: 'x' } });
export const append = (f, s) => (repo) => fs.appendFileSync(path.join(repo, f), s);
export const remove = (f) => (repo) => fs.rmSync(path.join(repo, f));
export const gitBashPath = (p) => p.replace(/^([A-Za-z]):[\\/]/, (m, d) => `/${d.toLowerCase()}/`).replaceAll('\\', '/');
