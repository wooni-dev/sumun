// [INFRA-20] E527 [탐색]: 진입 파일이 더한 시간 — 같은 입력(Bash ls)을 진입 파일(guard.mjs)과 본체(guard-core.mjs)로 10번씩 실행해 중앙값 비교.
// 저장소 파일을 바꾸지 않는다(판정만 실행). E526(실제 세션에서 깨뜨리고 복구)은 Claude Code 도구 호출로 했고 진행 기록에 명령 원문을 적었다.
// 실행: node scripts/probe/infra20-real.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'ls' } });
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const f of ['guard-core.mjs', 'guard.mjs']) {
  const ms = [];
  let out = '';
  for (let i = 0; i < 10; i++) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [path.join(ROOT, '.claude', 'hooks', f)], { input, env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT }, encoding: 'utf8' });
    ms.push(Date.now() - t0);
    out = `종료 ${r.status}, 출력 ${JSON.stringify(r.stdout.trim()).slice(0, 60)}`;
  }
  console.log(`${f}: 중앙값 ${median(ms)}ms (최소 ${Math.min(...ms)}, 최대 ${Math.max(...ms)}) — ${out}`);
}
