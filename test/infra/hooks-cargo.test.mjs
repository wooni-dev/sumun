// [INFRA-17] R5: Rust 테스트를 셈(npm test) 밖에서 직접 실행하는 명령은 hook이 늘 막는다. 사례: docs/ai/infra17-cases.md
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, guardDecision } from './_hook-fixture.mjs';

const { repo, cleanup } = makeRepo();
after(cleanup);

const blocked = [
  'cargo test',
  'cargo t',
  'cargo nextest run',
  'cargo +stable test',
  'cargo --locked test',
  'cargo -q test --manifest-path x/Cargo.toml',
  'cargo.exe test',
  'cargo bench',
  'cargo  test  -- --nocapture',
  'echo x; cargo test',
  'cargo test 2>&1 | tail -5',
  'cd sub && cargo nextest run --no-fail-fast',
];

for (const tool of ['Bash', 'PowerShell']) {
  for (const cmd of blocked) {
    test(`R5 ${tool}: "${cmd}" → 막힘`, () => {
      assert.equal(guardDecision(repo, tool, cmd), 'deny');
    });
  }
}

test('R5 PowerShell: 절대 경로·호출 연산자로 cargo·cargo-nextest를 불러도 막힘', () => {
  assert.equal(guardDecision(repo, 'PowerShell', '& "$env:USERPROFILE\\.cargo\\bin\\cargo.exe" nextest run'), 'deny');
  assert.equal(guardDecision(repo, 'PowerShell', 'C:\\Users\\x\\.cargo\\bin\\cargo-nextest.exe nextest run'), 'deny');
});

test('R5: 빌드된 테스트 실행 파일(target/…/deps/*.exe)을 직접 실행하면 막힘', () => {
  assert.equal(guardDecision(repo, 'PowerShell', '.\\target\\debug\\deps\\sumun_tests-1a2b3c4d.exe'), 'deny');
  assert.equal(guardDecision(repo, 'Bash', 'target/debug/deps/sumun_tests-1a2b3c4d.exe --list'), 'deny');
});
