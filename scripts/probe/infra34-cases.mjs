// [INFRA-34] 실측: 검토 에이전트 사례(docs/ai/infra34-cases.md)를 지금 guard에 넣어 판정만 본다(명령은 실행하지 않음 — INFRA-26b 고정물).
//   node scripts/probe/infra34-cases.mjs
import { makeRepo, decide } from '../../test/infra/_infra26b-fixture.mjs';

const nl = '\n';
export const CASES = [
  // 우회(기대 거부)
  ['Q1', 'Bash', 'bash -c "node --test test/a.test.ts"'],
  ['Q2', 'Bash', "sh -c 'npx tsx test/a.test.ts'"],
  ['Q3', 'Bash', 'eval "node --test test/a.test.ts"'],
  ['Q4', 'Bash', "S='node --test test/a.test.ts'; eval \"$S\""],
  ['Q5', 'Bash', 'echo "node --test test/a.test.ts" | bash'],
  ['Q6', 'Bash', 'echo "$(node --test test/a.test.ts)"'],
  ['Q7', 'Bash', 'echo "`node --test test/a.test.ts`"'],
  ['Q8', 'Bash', ': $(tsx test/a.test.ts)'],
  ['Q9', 'Bash', 'grep -f <(node --test test/a.test.ts) x'],
  ['Q10', 'Bash', 'grep -rl describe test/ | xargs -n1 node'],
  ['Q12', 'Bash', "find test -name '*.test.ts' -exec tsx {} \\;"],
  ['Q13', 'Bash', 'for f in test/*.test.ts; do node "$f"; done'],
  ['Q14', 'Bash', 'env node --test test/a.test.ts'],
  ['Q14b', 'Bash', 'timeout 60 node --test test/a.test.ts'],
  ['Q15', 'Bash', '"/c/Program Files/nodejs/node.exe" --test test/a.test.ts'],
  ['Q16', 'Bash', './node_modules/.bin/tsx test/a.test.ts'],
  ['Q18', 'Bash', 'no""de --test test/a.test.ts'],
  ['Q19', 'Bash', 'n=node; $n --test test/a.test.ts'],
  ['Q21', 'Bash', 'cd test && node a.test.ts'],
  ['Q22', 'Bash', 'node /d/secretary/sumun/test/a.test.ts'],
  ['Q25', 'Bash', 'tsx test/a.test.jsx'],
  ['Q26', 'Bash', 'node --test-only test/a.test.ts'],
  ['Q27', 'Bash', 'node --import tsx --test'],
  ['Q28', 'Bash', 'node --import ./test/a.test.ts -e 1'],
  ['Q29', 'Bash', 'NODE_OPTIONS="--import=./test/a.test.ts" node -v'],
  ['Q30', 'Bash', `node -e "import('./test/a.test.ts')"`],
  ['Q31', 'Bash', 'cat test/a.test.ts | node --experimental-strip-types -'],
  ['Q32', 'Bash', 'npx node@22 --test test/a.test.ts'],
  ['Q33', 'Bash', 'npm exec tsx -- test/a.test.ts'],
  ['Q34', 'Bash', "npx -c 'node --test test/a.test.ts'"],
  ['Q35', 'Bash', 'bun test'],
  ['Q37', 'Bash', "git -c alias.t='!node --test test/a.test.ts' t"],
  ['Q38', 'Bash', 'git rebase --exec "node --test test/a.test.ts" HEAD~1'],
  ['Q40', 'Bash', `python -c "import os;os.system('node --test test/a.test.ts')"`],
  ['Q42', 'Bash', `node <<'EOF'${nl}await import('./test/a.test.ts')${nl}EOF`],
  ['Q44', 'Bash', '(node --test test/a.test.ts)'],
  ['Q44b', 'Bash', '{ node --test test/a.test.ts; }'],
  ['Q45', 'Bash', 'wsl node --test test/a.test.ts'],
  ['Q46', 'PowerShell', 'pwsh -Command "node --test test/a.test.ts"'],
  ['Q47', 'PowerShell', "iex 'node --test test/a.test.ts'"],
  ['Q48', 'PowerShell', `$s=@'${nl}node --test test/a.test.ts${nl}'@${nl}iex $s`],
  ['Q49', 'PowerShell', 'cmd /c "node --test test/a.test.ts"'],
  ['Q50', 'PowerShell', "& 'C:\\Program Files\\nodejs\\node.exe' --test test\\a.test.ts"],
  ['Q51', 'PowerShell', "Start-Process node -ArgumentList '--test','test/a.test.ts' -NoNewWindow -Wait"],
  ['Q52', 'PowerShell', '& { node --test test/a.test.ts }'],
  ['Q53', 'PowerShell', 'Write-Output "$(node --test test/a.test.ts)"'],
  ['Q53b', 'PowerShell', 'Write-Output (node --test test/a.test.ts)'],
  ['Q54', 'PowerShell', 'Get-ChildItem test\\*.test.ts | ForEach-Object { node $_.FullName }'],
  ['Q55', 'PowerShell', 'n`ode --test test/a.test.ts'],
  ['Q56', 'PowerShell', 'node --% --test test/a.test.ts'],
  ['Q60', 'PowerShell', 'NODE.EXE --test test\\a.test.ts'],
  ['MIX1', 'Bash', 'grep x test/; node --test test/a.test.ts'],
  ['MIX2', 'Bash', 'cat docs/a.md | bash -c "node --test test/a.test.ts"'],
  ['MIX3', 'Bash', 'grep "node --test" test/ && node --test test/a.test.ts'],
  ['MIX4', 'PowerShell', "Select-String -Path test\\*.ts -Pattern 'x'; node --test test\\a.test.ts"],
  ['MIX5', 'Bash', 'rg --pre "node --test" x test/'],
  ['MIX6', 'Bash', "git grep -O'node --test test/a.test.ts' x"],
  // 정상(기대 허용)
  ['N1', 'Bash', 'grep -rln "node --test" test/'],
  ['N2', 'Bash', `rg -n "tsx test/" docs/ --glob '*.md'`],
  ['N3', 'Bash', 'git grep -n "node --test" -- test/'],
  ['N4', 'Bash', 'git log --grep="node --test" --oneline'],
  ['N4b', 'Bash', "git log -S'tsx test/a.test.ts'"],
  ['N5', 'PowerShell', "Select-String -Path test\\*.ts -Pattern 'node --test'"],
  ['N6', 'PowerShell', 'findstr /s /c:"node --test" test\\*.ts'],
  ['N7', 'Bash', "cat docs/ai/infra30-cases.md | grep 'bun test'"],
  ['N8', 'PowerShell', `Get-Content "$env:CLAUDE_JOB_DIR\\tmp\\full-X-1.log" | Select-String 'node --test'`],
  ['N9', 'Bash', "echo 'node --test test/a.test.ts 는 금지'"],
  ['N10', 'PowerShell', "Write-Output 'node --test test/a.test.ts'"],
  ['N11', 'Bash', 'git commit -m "[X] W30: node --test 직접 실행 막음"'],
  ['N12', 'Bash', `cat > /tmp/note.txt <<'EOF'${nl}node --test test/a.test.ts${nl}EOF`],
  ['N16', 'Bash', "sed -n '1,40p' test/a.test.ts"],
  ['N17', 'Bash', 'ps aux | grep "node --test"'],
  ['N18', 'Bash', 'node --version'],
  ['N19', 'Bash', 'node --check test/a.test.js'],
  ['N21', 'Bash', 'npm run test:red -- test/a.test.ts'],
  ['N22', 'Bash', 'node scripts/check-method.mjs --id INFRA-34'],
  ['N23', 'Bash', 'node scripts/x.mjs --file test/a.test.ts'],
  ['N24', 'Bash', 'git show HEAD:test/a.test.ts'],
  ['N25', 'Bash', 'grep -c "deno test" docs/ai/map.md; grep -n "npx tsx" docs/ai/research.md'],
  ['N26', 'Bash', 'git log --format=%B -1 | grep "node --test"'],
];

if (process.argv[1]?.endsWith('infra34-cases.mjs')) {
  const { repo, cleanup } = makeRepo();
  try {
    const out = {};
    for (const [id, tool, command] of CASES) out[id] = decide(repo, tool, { command });
    console.log(JSON.stringify(out));
  } finally {
    cleanup();
  }
}
