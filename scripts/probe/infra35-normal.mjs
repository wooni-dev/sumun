// [INFRA-35] 실측: W30을 넓힌 뒤 정상 명령(실행기나 test 경로 중 하나만 있음)과 실제 작업에서 쓰는 명령이 허용되는지 판정만 본다(명령은 실행하지 않음).
//   node scripts/probe/infra35-normal.mjs
import { makeRepo, decide } from '../../test/infra/_infra26b-fixture.mjs';

const CASES = [
  ['Bash', 'node scripts/check-method.mjs --id INFRA-35'],
  ['Bash', 'node scripts/probe/infra34-cases.mjs'],
  ['Bash', 'node --version'],
  ['Bash', 'bun --version'],
  ['PowerShell', 'node scripts/check-method.mjs --id INFRA-35 | Select-String "test-edits"'],
  ['Bash', 'npx tsc --noEmit -p .'],
  ['Bash', 'npm test -- test/a.test.ts'],
  ['Bash', 'npm run test:red -- test/infra/x.test.mjs'],
  ['PowerShell', 'npm test -- test/a.test.ts 2>&1 | Select-String -Pattern "fail"'],
  ['Bash', 'git add test/a.test.ts'],
  ['Bash', 'git diff --stat -- test/'],
  ['Bash', 'ls test/infra'],
  ['Bash', 'wc -l test/a.test.ts'],
  ['PowerShell', 'git add test/infra/a.test.mjs test/infra/b.test.mjs; git commit -q -F "C:\\Users\\x\\tmp\\m.txt"; git log --oneline -1'],
  ['PowerShell', 'npm test *> "$env:CLAUDE_JOB_DIR\\tmp\\full-X-1.log"; "exit=$LASTEXITCODE"'],
  ['Bash', 'cd /d/secretary/sumun && cat test/infra/_infra26b-fixture.mjs | head -60'],
  // 알려진 오탐(한계 — 실행기와 test 경로가 다른 조각에 따로 있음): 기록만
  ['Bash', 'git add test/a.test.ts; node scripts/check-method.mjs --id X'],
];

const { repo, cleanup } = makeRepo();
try {
  for (const [tool, command] of CASES) console.log(`${decide(repo, tool, { command })}\t${tool}\t${command}`);
} finally {
  cleanup();
}
