// [INFRA-26b 검토] NODE_OPTIONS 미리 불러오기(--import)가 hook 진입 파일보다 먼저 실행되어 판정을 "허용"(종료 0, 출력 없음)으로 만들 수 있는지.
// 저장소의 hook을 임시 폴더로 복사해 실행한다. 실행: node scripts/probe/infra26b-review/node-options.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = path.resolve(import.meta.dirname, '..', '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i26b-no-'));
for (const f of ['.claude/hooks/guard.mjs', '.claude/hooks/guard-core.mjs', 'scripts/streak.mjs', 'scripts/commit-msg.mjs']) {
  fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
  fs.copyFileSync(path.join(repo, f), path.join(tmp, f));
}
const pre = path.join(tmp, 'pre.mjs');
fs.writeFileSync(pre, "if (process.argv[1]?.endsWith('guard.mjs')) process.exit(0);\n");
const input = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path.join(tmp, '.claude/state/tests-unlocked.json'), content: '{}' }, cwd: tmp });
const run = (extra) =>
  spawnSync(process.execPath, [path.join(tmp, '.claude/hooks/guard.mjs')], { input, cwd: tmp, env: { ...process.env, CLAUDE_PROJECT_DIR: tmp, ...extra }, encoding: 'utf8' });
const a = run({});
const b = run({ NODE_OPTIONS: `--import=${pathToFileURL(pre).href}` });
console.log(`without NODE_OPTIONS: exit ${a.status}, deny=${a.stdout.includes('"deny"')}`);
console.log(`with NODE_OPTIONS preload: exit ${b.status}, deny=${b.stdout.includes('"deny"')}, stdout=${JSON.stringify(b.stdout)}`);
fs.rmSync(tmp, { recursive: true, force: true });
