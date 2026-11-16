// [INFRA-1] 테스트 실행기 (npm test / npm run test:red)
//
//   npm test                       → 테스트 실행 + 연속 실패 카운터 갱신 + 실행 기록
//   npm run test:red -- <파일...>  → 구현 전 확인: 모든 테스트가 "실패"해야 성공
//                                    (개발 전부터 통과하는 테스트는 아무것도 검증하지 않을 수 있음, 개발 방식 6행)
//
// 결과는 .claude/state/ 에 남긴다. 이 폴더는 hook이 보호하므로 Claude가 직접 고칠 수 없다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseJunit, updateStreak, stopped, STOP_AFTER, bigUnitExempt, bigUnitsFromTree, bigTodoSummary, waitFilesFromTree, bigTodoRejected, exitWithRejected } from './streak.mjs';
import { runRust, combineRun, redCheck, classifyFailure } from './rust-tests.mjs';
import { nodeTestArgs } from './node-test-args.mjs';

const projectDir = path.resolve(import.meta.dirname, '..');
const stateDir = path.join(projectDir, '.claude', 'state');
const junitPath = path.join(stateDir, 'junit.xml');
const streakPath = path.join(stateDir, 'test-streak.json');

const args = process.argv.slice(2);
const red = args.includes('--red');
const files = args.filter((a) => a !== '--red');
// [INFRA-17] .rs 인자는 Rust 테스트(cargo nextest), 나머지는 Node 테스트
const rsArgs = files.filter((f) => f.endsWith('.rs')).map((f) => path.relative(projectDir, path.resolve(projectDir, f)).replaceAll('\\', '/'));
const nodeFiles = files.filter((f) => !f.endsWith('.rs'));
const runNode = files.length === 0 || nodeFiles.length > 0;
const runRustTests = files.length === 0 || rsArgs.length > 0;
// Node 24의 node --test는 폴더 인자를 파일로 취급한다 [확인됨] → glob으로 지정
const targets = files.length ? nodeFiles : ['test/**/*.test.ts', 'test/**/*.test.mjs'];

fs.mkdirSync(stateDir, { recursive: true });
fs.rmSync(junitPath, { force: true });

let run = { status: 0 };
let nodeResults = [];
if (runNode) {
  run = spawnSync(
    process.execPath,
    nodeTestArgs(junitPath, targets),
    { cwd: projectDir, stdio: 'inherit' },
  );
  if (!fs.existsSync(junitPath)) {
    console.error('\n⛔ junit 결과가 없습니다. 테스트 실행기 자체가 실패했습니다.');
    process.exit(run.status ?? 1);
  }
  nodeResults = parseJunit(fs.readFileSync(junitPath, 'utf8'), projectDir);
}

// [INFRA-17] Rust 테스트: Cargo.toml이나 test/ 아래 .rs가 있을 때만 해당. 해당되는데 못 돌면 고정 키 실패(R1·R3·R4)
const rust = runRustTests ? runRust({ projectDir, only: rsArgs.length ? rsArgs : null }) : { applicable: false, ran: false, results: [] };
const combined = combineRun({ nodeExit: run.status, nodeResults, rust });
const results = combined.results;

// [INFRA-9] 큰 단위 테스트의 대기(todo) 실패는 연속 실패에서 뺀다. 판정 근거(목적 나무, 파일 존재, -T 파일 내용)는 이 실행기가 직접 읽는다
let tree = '';
try {
  tree = fs.readFileSync(path.join(projectDir, 'docs', 'ai', 'purpose-tree.md'), 'utf8');
} catch {}
const bigCtx = {
  bigUnits: bigUnitsFromTree(tree),
  exists: (p) => fs.existsSync(path.join(projectDir, p)),
  readFile: (f) => fs.readFileSync(path.join(projectDir, f), 'utf8'),
  // [INFRA-19] git이 무시하는 P는 커밋할 수 없어 대기로 인정하지 않는다(V4). git이 못 돌면 무시로 본다(안전한 쪽)
  ignored: (p) => spawnSync('git', ['check-ignore', '-q', '--no-index', '--', p], { cwd: projectDir }).status !== 1,
  // [INFRA-19] 목적 나무의 그 큰 단위 아래 "대기 파일 P"와 같아야 한다(V5)
  waitFiles: waitFilesFromTree(tree),
};
const exempt = (r) => bigUnitExempt(r, bigCtx);
const failedCount = results.filter((r) => r.failed && !exempt(r)).length;
const exemptFailed = results.filter((r) => r.failed && exempt(r)).length;
const bigTodo = bigTodoSummary(results, bigCtx);
const rejected = bigTodoRejected(results, bigCtx);
const exitCode = exitWithRejected(combined.exitCode, rejected);

fs.writeFileSync(
  path.join(stateDir, 'last-run.json'),
  JSON.stringify(
    // full = 대상 인자 없이 전체를 실행했는가. 큰 단위가 끝날 때 check-method가 이 기록으로 "대기 0"을 확인한다(사례 23)
    // [INFRA-17] full은 Rust가 해당될 때 실제로 돌았을 때만 참(R3). exitCode는 Node·Rust를 합친 값(R14)
    { at: new Date().toISOString(), mode: red ? 'red' : 'normal', targets: [...targets, ...rsArgs], full: files.length === 0 && (!combined.rust.applicable || combined.rust.ran), exitCode, total: results.length, failed: failedCount, exemptFailed, bigTodo, bigTodoRejected: rejected, rust: combined.rust },
    null,
    2,
  ),
);

// 사례 22: 대기 실패만 있으면 종료 코드가 0이라 "통과"로 오해하기 쉽다. 따로 보여 준다
for (const [id, { todo, failed }] of Object.entries(bigTodo)) {
  console.log(`\nℹ 큰 단위 대기(todo) ${id}: ${todo}개, 그중 실패 ${failed}개 — 대기 중인 파일이 생기면 실제 검사가 된다. 큰 단위가 끝날 때는 0개여야 한다`);
}
// 사례 18: 대기 중인데 통과하는 테스트는 아무것도 검사하지 않을 수 있다
for (const r of results.filter((r) => typeof r.todo === 'string' && !r.failed && bigUnitExempt({ ...r, failed: true }, bigCtx))) {
  console.log(`⚠ 대기 중인데 통과한 큰 단위 테스트: ${r.key} (빈 테스트인지 확인)`);
}
// [INFRA-19] 인정되지 않은 -T todo는 이유와 함께 따로 보인다(V1·V2, Q5). 그중 실패가 있으면 종료 코드 1(Q1)
const REASON = {
  'bad-file': '파일 이름이 test/<폴더>/<큰단위ID>-T.test.ts|mjs가 아님',
  'not-big-unit': '목적 나무의 큰 단위가 아님',
  'bad-reason': 'todo 이유가 "대기: src/…" 또는 "대기: ui/…"(점으로 시작하는 조각 없음)이 아님',
  'not-in-tree': '목적 나무의 그 큰 단위 아래 "대기 파일 P"에 없음',
  exists: '대기 파일이 이미 있음 — todo를 풀어야 함',
  ignored: '대기 파일이 git 무시 대상',
  unreadable: '-T 파일을 읽을 수 없음',
  'has-export': '-T 파일에 export가 있음',
};
for (const x of rejected) {
  console.log(`⛔ 대기로 인정되지 않은 todo${x.failed ? '(실패)' : ''}: ${x.key} — ${REASON[x.reason] ?? x.reason}`);
}

if (red) {
  let bad = false;
  // Node 쪽: 지정한 Node 파일의 테스트가 모두 실패해야 한다(기존 규칙)
  if (runNode) {
    const passed = nodeResults.filter((r) => !r.failed);
    if (nodeResults.length === 0) {
      console.error('\n⛔ [red] 실행된 Node 테스트가 없습니다.');
      bad = true;
    } else if (passed.length) {
      console.error(`\n⛔ [red] 구현 전인데 통과한 테스트가 ${passed.length}개 있습니다. 아무것도 검증하지 않는 테스트일 수 있습니다:`);
      for (const p of passed) console.error(`   - ${p.key}`);
      bad = true;
    }
  }
  // [INFRA-17] Rust 쪽: 지정한 .rs 파일마다 선언된 테스트가 모두 실행되고 모두 실패해야 한다(R2·R10·R12), 실패 유형을 나눠 보인다(R26)
  if (rsArgs.length) {
    const check = redCheck({ rsFiles: rsArgs, declared: rust.declared ?? {}, rust });
    const rf = rust.results.filter((r) => r.failed && !r.key.startsWith('rust::'));
    for (const r of rf) console.log(`   [${classifyFailure(r.message) === 'assert' ? '단언' : '그 밖'}] ${r.key}: ${String(r.message ?? '').split('\n').find((l) => l && !l.startsWith('thread ')) ?? ''}`);
    const asserts = rf.filter((r) => classifyFailure(r.message) === 'assert').length;
    console.log(`ℹ [red] Rust 실패 유형: 단언 실패 ${asserts}개, 그 밖 패닉 ${rf.length - asserts}개`);
    if (!check.ok) {
      console.error('\n⛔ [red] Rust:');
      for (const p of check.problems) console.error(`   - ${p}`);
      bad = true;
    }
  }
  if (bad) process.exit(1);
  console.log(`\n✅ [red] ${results.length}개 모두 실패. 위 출력에서 실패 이유가 "올바른 이유"인지 확인하세요.`);
  process.exit(0);
}

const prev = fs.existsSync(streakPath) ? JSON.parse(fs.readFileSync(streakPath, 'utf8')).counts : {};
const counts = updateStreak(prev, results, exempt);
fs.writeFileSync(streakPath, JSON.stringify({ counts }, null, 2));

const hit = stopped(counts);
if (hit.length) {
  console.error(`\n⛔ 같은 테스트가 ${STOP_AFTER}회 연속 실패했습니다. 멈추고 사용자에게 보고하세요 (코드 수정과 테스트 재실행은 hook이 막습니다):`);
  for (const [key, n] of hit) console.error(`   - ${key} (${n}회)`);
}
if (combined.rust.applicable) console.log(`ℹ Rust 테스트: ${combined.rust.ran ? `${combined.rust.total}개, 실패 ${combined.rust.failed}개` : `실행 못 함 — ${combined.rust.reason}`}`);
process.exit(exitCode);
