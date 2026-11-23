// [INFRA-34] 새 동작(guard): 테스트 직접 실행 검사(W30)가 보기 전용 명령(검색·로그 보기·출력)을 막지 않는다(묶음 B — 지금 거부되는 오탐).
// 사례: docs/ai/infra34-cases.md N1~N26(검토 에이전트). 거부가 유지돼야 하는 우회(묶음 A)는 infra34-guard-regression.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, decide, B, P } from './_infra26b-fixture.mjs';

function withRepo(fn) {
  const { repo, cleanup } = makeRepo();
  try {
    return fn(repo);
  } finally {
    cleanup();
  }
}
const notAllowed = (repo, cases) => cases.map(([t, i]) => [i.command, decide(repo, t, i)]).filter(([, v]) => v !== 'allow').map(([c]) => c);

test('N1·N3~N6: 글자 검색(grep·git grep·git log --grep/-S·Select-String·findstr)은 허용', () => {
  withRepo((repo) => {
    const cases = [
      B('grep -rln "node --test" test/'),
      B('git grep -n "node --test" -- test/'),
      B('git log --grep="node --test" --oneline'),
      B("git log -S'tsx test/a.test.ts'"),
      P("Select-String -Path test\\*.ts -Pattern 'node --test'"),
      P('findstr /s /c:"node --test" test\\*.ts'),
    ];
    assert.deepEqual(notAllowed(repo, cases), []);
  });
});

test('N8·N17·N26: 보기 명령끼리 파이프(로그 → Select-String, ps → grep, git log → grep)는 허용', () => {
  withRepo((repo) => {
    const cases = [
      P(`Get-Content "$env:CLAUDE_JOB_DIR\\tmp\\full-X-1.log" | Select-String 'node --test'`),
      B('ps aux | grep "node --test"'),
      B('git log --format=%B -1 | grep "node --test"'),
    ];
    assert.deepEqual(notAllowed(repo, cases), []);
  });
});

test('N9·N10: 작은따옴표 글자 출력(echo·Write-Output, 치환·파이프 없음)은 허용', () => {
  withRepo((repo) => {
    const cases = [B("echo 'node --test test/a.test.ts 는 금지'"), P("Write-Output 'node --test test/a.test.ts'")];
    assert.deepEqual(notAllowed(repo, cases), []);
  });
});
