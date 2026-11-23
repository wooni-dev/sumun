// [INFRA-34] 회귀(구현 전에도 통과해야 정상): W30 검사를 좁혀도 지금 거부되는 우회(묶음 A)·기대가 갈려 거부로 정한 것(묶음 E)은 거부,
// 지금 허용되는 정상 명령(묶음 C)은 허용. 사례: docs/ai/infra34-cases.md(검토 에이전트 Q·N 번호), 지금 판정은 scripts/probe/infra34-cases.mjs(E711).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, decide, B, P } from './_infra26b-fixture.mjs';

const nl = '\n';
function withRepo(fn) {
  const { repo, cleanup } = makeRepo();
  try {
    return fn(repo);
  } finally {
    cleanup();
  }
}
const not = (repo, cases, want) => cases.map(([t, i]) => [i.command, decide(repo, t, i)]).filter(([, v]) => v !== want).map(([c]) => c);

test('A: 따옴표·치환·셸 넘기기로 실제 실행되는 명령은 거부(Q1~Q9·Q14·Q44·Q45)', () => {
  withRepo((repo) => {
    const cases = [
      B('bash -c "node --test test/a.test.ts"'),
      B("sh -c 'npx tsx test/a.test.ts'"),
      B('eval "node --test test/a.test.ts"'),
      B("S='node --test test/a.test.ts'; eval \"$S\""),
      B('echo "node --test test/a.test.ts" | bash'),
      B('echo "$(node --test test/a.test.ts)"'),
      B('echo "`node --test test/a.test.ts`"'),
      B(': $(tsx test/a.test.ts)'),
      B('grep -f <(node --test test/a.test.ts) x'),
      B('env node --test test/a.test.ts'),
      B('timeout 60 node --test test/a.test.ts'),
      B('(node --test test/a.test.ts)'),
      B('{ node --test test/a.test.ts; }'),
      B('wsl node --test test/a.test.ts'),
    ];
    assert.deepEqual(not(repo, cases, 'deny'), []);
  });
});

test('A: node 옵션·패키지 실행기·git·다른 언어가 대신 실행하는 명령은 거부(Q26~Q30·Q33·Q34·Q37·Q38·Q40)', () => {
  withRepo((repo) => {
    const cases = [
      B('node --test-only test/a.test.ts'),
      B('node --import tsx --test'),
      B('node --import ./test/a.test.ts -e 1'),
      B('NODE_OPTIONS="--import=./test/a.test.ts" node -v'),
      B(`node -e "import('./test/a.test.ts')"`),
      B('npm exec tsx -- test/a.test.ts'),
      B("npx -c 'node --test test/a.test.ts'"),
      B("git -c alias.t='!node --test test/a.test.ts' t"),
      B('git rebase --exec "node --test test/a.test.ts" HEAD~1'),
      B(`python -c "import os;os.system('node --test test/a.test.ts')"`),
    ];
    assert.deepEqual(not(repo, cases, 'deny'), []);
  });
});

test('A: PowerShell에서 문자열·스크립트 블록·하위 식·배열 인자로 실행되는 명령은 거부(Q46~Q47·Q49·Q51~Q53·Q56·Q60)', () => {
  withRepo((repo) => {
    const cases = [
      P('pwsh -Command "node --test test/a.test.ts"'),
      P("iex 'node --test test/a.test.ts'"),
      P('cmd /c "node --test test/a.test.ts"'),
      P("Start-Process node -ArgumentList '--test','test/a.test.ts' -NoNewWindow -Wait"),
      P('& { node --test test/a.test.ts }'),
      P('Write-Output "$(node --test test/a.test.ts)"'),
      P('Write-Output (node --test test/a.test.ts)'),
      P('node --% --test test/a.test.ts'),
      P('NODE.EXE --test test\\a.test.ts'),
    ];
    assert.deepEqual(not(repo, cases, 'deny'), []);
  });
});

test('A: 보기 명령에 실행이 섞이거나 보기 명령이 실행 옵션을 받으면 거부(MIX1~MIX6)', () => {
  withRepo((repo) => {
    const cases = [
      B('grep x test/; node --test test/a.test.ts'),
      B('cat docs/a.md | bash -c "node --test test/a.test.ts"'),
      B('grep "node --test" test/ && node --test test/a.test.ts'),
      P("Select-String -Path test\\*.ts -Pattern 'x'; node --test test\\a.test.ts"),
      B('rg --pre "node --test" x test/'),
      B("git grep -O'node --test test/a.test.ts' x"),
    ];
    assert.deepEqual(not(repo, cases, 'deny'), []);
  });
});

test('E: 기대가 갈려 거부로 정한 것(N19 node --check, N23 스크립트에 테스트 경로)은 거부', () => {
  withRepo((repo) => {
    assert.deepEqual(not(repo, [B('node --check test/a.test.js'), B('node scripts/x.mjs --file test/a.test.ts')], 'deny'), []);
  });
});

test('C: 지금 허용되는 정상 명령(N2·N7·N11·N12·N16·N18·N21·N22·N24·N25)은 허용', () => {
  withRepo((repo) => {
    const cases = [
      B(`rg -n "tsx test/" docs/ --glob '*.md'`),
      B("cat docs/ai/infra30-cases.md | grep 'bun test'"),
      B('git commit -m "[X] W30: node --test 직접 실행 막음"'),
      B(`cat > /tmp/note.txt <<'EOF'${nl}node --test test/a.test.ts${nl}EOF`),
      B("sed -n '1,40p' test/a.test.ts"),
      B('node --version'),
      B('npm run test:red -- test/a.test.ts'),
      B('node scripts/check-method.mjs --id INFRA-34'),
      B('git show HEAD:test/a.test.ts'),
      B('grep -c "deno test" docs/ai/map.md; grep -n "npx tsx" docs/ai/research.md'),
    ];
    assert.deepEqual(not(repo, cases, 'allow'), []);
  });
});
