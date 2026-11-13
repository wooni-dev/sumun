// [INFRA-17] 회귀: 테스트를 실행하지 않는 cargo 명령은 계속 허용된다(구현 전에도 통과해야 정상, O9). 사례 R5의 반대쪽
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, guardDecision } from './_hook-fixture.mjs';

const { repo, cleanup } = makeRepo();
after(cleanup);

test('전제(O30): 이 fixture에서 hook은 실제로 막는다 — 커밋된 테스트 파일 쓰기', () => {
  assert.equal(guardDecision(repo, 'Bash', 'echo x > test/a.test.ts'), 'deny');
});

for (const cmd of [
  'cargo build',
  'cargo build --release',
  'cargo check --tests',
  'cargo metadata --no-deps --format-version 1',
  'cargo --version',
  'cargo install cargo-nextest --locked',
  'cargo nextest --version',
  'git log --oneline -3',
]) {
  test(`회귀: "${cmd}" → 허용`, () => {
    assert.equal(guardDecision(repo, 'PowerShell', cmd), 'allow');
  });
}
