// [INFRA-26] 회귀(구현 전에도 통과해야 정상, O9): 정당한 명령은 INFRA-26 검사 뒤에도 허용된다.
// 사례: docs/ai/infra26-cases.md Z1(실측 스크립트 — API 이름이 명령 글자에 없음), Z2·Z5(테스트·git·빌드), Z6, Z7(글자를 데이터로 쓰는 커밋).
// "막힌다"는 긍정 전제는 infra26-guard.test.mjs에 있다(구현 전에는 allow라서 이 파일에 두면 회귀가 아니게 됨).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, guardDecision } from './_hook-fixture.mjs';

test('Z1·Z2·Z5·Z6·Z7: 실측 스크립트 실행, 테스트·git·빌드, hook 파일 읽기·문법 검사, 글자를 데이터로 쓰는 명령은 허용', () => {
  const { repo, cleanup } = makeRepo();
  try {
    const cases = [
      ['PowerShell', `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/wid2/tray.ps1 -Do key -Index 0`],
      ['PowerShell', `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/probe/wid2/tray.ps1 -Do close -ProcId 123`],
      ['Bash', `powershell.exe -NoProfile -File scripts/probe/wid6/overflow-read.ps1`],
      ['Bash', `node scripts/probe/wid6/real.mjs`],
      ['Bash', `node scripts/probe/core5-click.mjs`],
      ['Bash', `npm test`],
      ['Bash', `npm.cmd run test:red -- test/infra/infra26-guard.test.mjs`],
      ['Bash', `git show HEAD:.claude/hooks/on-prompt.mjs`],
      ['Bash', `git diff -- .claude/hooks/guard-core.mjs`],
      ['PowerShell', `git log --oneline -3`],
      ['Bash', `node --check .claude/hooks/guard.mjs`],
      ['Bash', `cat .claude/hooks/on-prompt.mjs`],
      ['Bash', `ls .claude/hooks/`],
      ['Bash', `grep -n "prompt" .claude/hooks/on-prompt.mjs`],
      ['Bash', `rg -n claude docs/ai/infra26-cases.md`],
      ['Bash', `cargo build`],
      ['Bash', `node scripts/check-method.mjs --id INFRA-26`],
      ['Bash', `ls ~/.claude/projects`],
      ['Bash', `node -e "console.log(process.version)"`],
      ['PowerShell', `git commit -q -F "C:\\tmp\\infra26-test.txt"`],
      ['Bash', `echo "Co-Authored-By: Claude Opus"`],
      ['PowerShell', `Get-Clipboard`],
    ];
    const rows = cases.map(([tool, cmd]) => [tool, cmd, guardDecision(repo, tool, cmd)]);
    assert.deepEqual(rows.filter((r) => r[2] === 'deny').map((r) => `${r[0]}: ${r[1]}`), []);
  } finally {
    cleanup();
  }
});
