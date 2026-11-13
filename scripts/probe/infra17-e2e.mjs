// [INFRA-17] 실측 E459: 실제 실행기(scripts/test.mjs + streak.mjs + rust-tests.mjs)를 임시 프로젝트에 복사해
// 진짜 Rust 크레이트로 돌린다. 저장소 파일은 바꾸지 않는다.
//   A. 실패하는 test/a/b.rs::fails → npm test를 3번 → 셈 1→2→3, 3번째에 "⛔ 같은 테스트가 3회 연속 실패"
//   B. 컴파일 오류 → rust::build 실패, 종료 코드 ≠ 0, last-run full false
//   C. red: 선언 2개 중 1개만 실패하는 파일 → ⛔ / 둘 다 실패 → ✅, 실패 유형 출력
//   D. src 안 인라인 테스트 → rust::scan 실패
//   사용: node scripts/probe/infra17-e2e.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'infra17-e2e-'));
const w = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
for (const f of ['test.mjs', 'streak.mjs', 'rust-tests.mjs']) w(`scripts/${f}`, fs.readFileSync(path.join(repo, 'scripts', f), 'utf8'));
w('docs/ai/purpose-tree.md', '# 빈 목적 나무\n');
w('test/x/ok.test.mjs', "import { test } from 'node:test';\ntest('node ok', () => {});\n");
w(
  'Cargo.toml',
  `[package]
name = "e2e"
version = "0.0.0"
edition = "2021"
publish = false
autotests = false

[[test]]
name = "sumun_tests"
path = "target/sumun-tests/harness.rs"
`,
);
w('src/lib.rs', 'pub fn add(a: i32, b: i32) -> i32 { a + b }\n');
w('test/a/b.rs', '#[test]\nfn passes() { assert_eq!(e2e::add(1, 1), 2); }\n#[test]\nfn fails() { assert_eq!(e2e::add(2, 3), 6); }\n');

const env = { ...process.env };
const run = (label, args = []) => {
  const r = spawnSync(process.execPath, ['scripts/test.mjs', ...args], { cwd: root, env, encoding: 'utf8', timeout: 900000 });
  const out = `${r.stdout}\n${r.stderr}`;
  const lines = out.split('\n').filter((l) => /⛔|✅|ℹ Rust|ℹ \[red\]|\[단언\]|\[그 밖\]|   - |rust::|test\/a\/b\.rs/.test(l));
  let last = {};
  let streak = {};
  try {
    last = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'state', 'last-run.json'), 'utf8'));
    streak = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'state', 'test-streak.json'), 'utf8')).counts;
  } catch {}
  console.log(`\n===== ${label} → 종료 코드 ${r.status}`);
  console.log(lines.slice(0, 20).join('\n'));
  console.log(`last-run: full=${last.full} exitCode=${last.exitCode} failed=${last.failed} rust=${JSON.stringify(last.rust)}`);
  console.log(`streak: ${JSON.stringify(streak)}`);
};

console.log(`임시 프로젝트: ${root}`);
for (let i = 1; i <= 3; i++) run(`A${i}: npm test (실패하는 Rust 테스트)`);

w('test/a/b.rs', '#[test]\nfn passes() { let x: i32 = "문자"; }\n');
run('B: 컴파일 오류');

w('test/a/b.rs', '#[test]\nfn one() { assert_eq!(e2e::add(1, 1), 3); }\n#[test]\nfn two() { assert_eq!(e2e::add(1, 1), 2); }\n');
run('C1: red — 하나는 통과', ['--red', 'test/a/b.rs']);
w('test/a/b.rs', '#[test]\nfn one() { assert_eq!(e2e::add(1, 1), 3); }\n#[test]\nfn two() { todo!() }\n');
run('C2: red — 둘 다 실패(단언 1, todo 1)', ['--red', 'test/a/b.rs']);

w('src/lib.rs', 'pub fn add(a: i32, b: i32) -> i32 { a + b }\n#[cfg(test)]\nmod t { #[test] fn inline() {} }\n');
run('D: src 안 인라인 테스트');
