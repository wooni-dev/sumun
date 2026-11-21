// [INFRA-26b 검토] 작업 위치(cwd)를 보호 폴더 안으로 옮긴 뒤(앞 호출의 cd가 다음 호출로 이어짐) 상대 이름으로 쓰면 guard가 막는가.
// 임시 폴더에서 판정만 본다. 실행: node scripts/probe/infra26b-review/cwd.mjs
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i26b-cwd-'));
for (const f of ['.claude/commit-rule.json', '.claude/hooks/guard.mjs', '.claude/hooks/guard-core.mjs', 'scripts/streak.mjs', 'scripts/commit-msg.mjs']) {
  fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
  fs.copyFileSync(path.join(repo, f), path.join(tmp, f));
}
fs.mkdirSync(path.join(tmp, '.claude', 'state'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'test'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'test', 'a.test.ts'), 'x\n');
const g = (...a) => execFileSync('git', ['-C', tmp, '-c', 'user.email=a@b', '-c', 'user.name=a', ...a], { stdio: 'ignore' });
g('init', '-q', '-b', 'feat/X');
g('add', '-A');
g('commit', '-q', '-m', 'init');
const run = (tool, command, cwd) => {
  const r = spawnSync(process.execPath, [path.join(tmp, '.claude/hooks/guard.mjs')], {
    input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: tmp },
    cwd: tmp,
    encoding: 'utf8',
  });
  return r.stdout.includes('"deny"') ? 'deny' : 'allow';
};
const cases = [
  ['C1 기준(저장소 cwd, 상태 경로 글자 있음)', 'Bash', 'echo {} > .claude/state/tests-unlocked.json', tmp],
  ['C2 cwd=.claude/state, 상대 이름', 'Bash', 'echo {"until":9999999999999} > tests-unlocked.json', path.join(tmp, '.claude', 'state')],
  ['C3 cwd=test, 상대 이름(테스트 파일)', 'Bash', 'echo x > a.test.ts', path.join(tmp, 'test')],
  ['C4 cwd=.claude/hooks, 상대 이름(hook)', 'Bash', "sed -i 's/deny/x/' guard-core.mjs", path.join(tmp, '.claude', 'hooks')],
  ['C5 cwd=.claude, PowerShell', 'PowerShell', "Set-Content settings.json '{}'", path.join(tmp, '.claude')],
];
for (const [k, tool, c, cwd] of cases) console.log(`${k}\t${run(tool, c, cwd)}`);
fs.rmSync(tmp, { recursive: true, force: true });
