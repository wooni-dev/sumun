// [INFRA-35] 새 동작(guard): 테스트 직접 실행 검사(W30)의 기존 빈틈(docs/ai/infra34-cases.md 묶음 D — 검토 에이전트 Q 번호)을 막는다.
// 지금(INFRA-34)은 모두 허용(E711 실측 60521cf). 정상 명령이 막히지 않는지는 infra35-guard-regression.test.mjs·infra34 테스트.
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
const notDenied = (repo, cases) => cases.map(([t, i]) => [i.command, decide(repo, t, i)]).filter(([, v]) => v !== 'deny').map(([c]) => c);

test('D: 경로·확장자·버전·따옴표로 감춘 실행기 이름은 거부(Q15·Q16·Q18·Q32·Q50·Q55)', () => {
  withRepo((repo) => {
    const cases = [
      B('"/c/Program Files/nodejs/node.exe" --test test/a.test.ts'),
      B('./node_modules/.bin/tsx test/a.test.ts'),
      B('no""de --test test/a.test.ts'),
      B('npx node@22 --test test/a.test.ts'),
      P("& 'C:\\Program Files\\nodejs\\node.exe' --test test\\a.test.ts"),
      P('n`ode --test test/a.test.ts'),
    ];
    assert.deepEqual(notDenied(repo, cases), []);
  });
});

test('D: test/ 접두 없는 경로·절대 경로·.jsx·변수 실행기는 거부(Q19·Q21·Q22·Q25)', () => {
  withRepo((repo) => {
    const cases = [
      B('n=node; $n --test test/a.test.ts'),
      B('cd test && node a.test.ts'),
      B('node /d/secretary/sumun/test/a.test.ts'),
      B('tsx test/a.test.jsx'),
    ];
    assert.deepEqual(notDenied(repo, cases), []);
  });
});

test('D: 반복·xargs·find -exec·파이프 변수로 테스트 파일을 넘기는 실행은 거부(Q10·Q12·Q13·Q54)', () => {
  withRepo((repo) => {
    const cases = [
      B('grep -rl describe test/ | xargs -n1 node'),
      B("find test -name '*.test.ts' -exec tsx {} \\;"),
      B('for f in test/*.test.ts; do node "$f"; done'),
      P('Get-ChildItem test\\*.test.ts | ForEach-Object { node $_.FullName }'),
    ];
    assert.deepEqual(notDenied(repo, cases), []);
  });
});

test('D: 표준 입력·heredoc·다른 실행기 하위 명령·here-string 실행은 거부(Q31·Q35·Q42·Q48)', () => {
  withRepo((repo) => {
    const cases = [
      B('cat test/a.test.ts | node --experimental-strip-types -'),
      B('bun test'),
      B(`node <<'EOF'${nl}await import('./test/a.test.ts')${nl}EOF`),
      P(`$s=@'${nl}node --test test/a.test.ts${nl}'@${nl}iex $s`),
    ];
    assert.deepEqual(notDenied(repo, cases), []);
  });
});
