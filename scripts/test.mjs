// [INFRA-1] 테스트 실행기 (npm test / npm run test:red)
//
//   npm test                       → 테스트 실행 + 연속 실패 카운터 갱신 + 실행 기록
//   npm run test:red -- <파일...>  → 구현 전 확인: 모든 테스트가 "실패"해야 성공
//                                    (개발 전부터 통과하는 테스트는 아무것도 검증하지 않을 수 있음, 개발 방식 6행)
//
// 결과는 .claude/state/ 에 남긴다. 이 폴더는 hook이 보호하므로 Claude가 직접 고칠 수 없다.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseJunit, updateStreak, stopped, STOP_AFTER, bigUnitExempt, bigUnitsFromTree, bigTodoSummary, waitFilesFromTree, bigTodoRejected, exitWithRejected } from './streak.mjs';
import { runRust, combineRun, redCheck, classifyFailure } from './rust-tests.mjs';
import { nodeTestArgs } from './node-test-args.mjs';
import { NODE_GLOBS, planNodeRuns, runnerFailures, redMissing, mergeStatus, isFull, measureDynamicPorts, waitForPorts, serialJunits, redEnvProblems, PORT_LIMIT, PORT_CAP_MS, PORT_BUDGET_MS, PORT_STEP_MS } from './node-plan.mjs';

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
const targets = files.length ? nodeFiles : NODE_GLOBS;
const lastRunPath = path.join(stateDir, 'last-run.json');

fs.mkdirSync(stateDir, { recursive: true });
// [INFRA-21] 도중에 죽어도 옛 성공 기록(full true)이 남지 않게, 시작할 때 "진행 중"을 먼저 쓴다(V11·Q6)
fs.writeFileSync(lastRunPath, JSON.stringify({ at: new Date().toISOString(), mode: red ? 'red' : 'normal', running: true, full: false, targets: [...targets, ...rsArgs] }, null, 2));

// [INFRA-21] 대상을 실행기가 실제 파일로 펼친다(V4·V9·Q7). 앱을 띄우는 파일(앱 도우미 import)은 병렬 묶음이 끝난 뒤
// 하나씩(--test-concurrency=1) 돈다(Q1~Q3). 묶음마다 junit을 따로 받고(V1), 실행 전에 지우며(V2), 빈 묶음은 부르지 않는다(V3).
// junit이 없으면 바로 끝내지 않고 고정 키 실패로 센다(V7·Q5). 모든 호출은 nodeTestArgs를 거친다(V10)
const statuses = [];
const missing = [];
const phaseMs = {};
let plan = { parallel: [], serial: [], problems: [] };
const nodeResults = [];

// [INFRA-23] 연결 포트 기다림(docs/ai/infra23-cases.md): 병렬 묶음 앞·따로 묶음 파일마다·Rust 앞(Q9). 동적 포트를 기준보다 많이 쓰고
// 있으면 줄 때까지 기다린다. 상한에 닿아도 그대로 돌고 기록만(Q1), 측정 실패는 경고하고 진행(Q7). 끄는 손잡이는 두지 않는다(V33)
const portWaits = [];
let waitTotalMs = 0;
async function gate(label) {
  const w = await waitForPorts({
    measure: measureDynamicPorts, limit: PORT_LIMIT, capMs: PORT_CAP_MS, budgetMs: PORT_BUDGET_MS - waitTotalMs, stepMs: PORT_STEP_MS,
    now: () => performance.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
  w.waitedMs = Math.round(w.waitedMs);
  waitTotalMs += w.waitedMs;
  portWaits.push({ label, ...w });
  const secs = `${(w.waitedMs / 1000).toFixed(1)}초`;
  if (w.failed) console.log(`⚠ 연결 포트를 재지 못함(${label}): ${w.reason} — 기다리지 않고 진행`);
  else if (w.capped) console.log(`⚠ 연결 포트 기다림 상한(${label}): 동적 포트 ${w.from} → ${w.to}개, ${secs} — 그대로 진행`);
  else if (w.waitedMs > 0) console.log(`ℹ 연결 포트 기다림(${label}): 동적 포트 ${w.from} → ${w.to}개, ${secs}`);
}

if (runNode) {
  const all = fs.globSync(NODE_GLOBS, { cwd: projectDir }).map((f) => f.replaceAll('\\', '/')).sort();
  plan = planNodeRuns({ args: nodeFiles, all, read: (f) => fs.readFileSync(path.join(projectDir, f), 'utf8'), root: projectDir });
  for (const p of plan.problems) console.error(`⛔ ${p}`);
  if (plan.serial.length) console.log(`ℹ 따로 실행(하나씩): ${plan.serial.length}개 — 병렬 묶음 ${plan.parallel.length}개가 끝난 뒤`);
  // [INFRA-23] junit은 node --test가 시작할 때 만들어져, 실행기가 도중에 죽어도 반쯤 쓴 파일이 남는다(E564 — V1).
  // 호출이 죽었거나(status null) 닫는 </testsuites>가 없으면 결과가 없는 것으로 본다
  const readJunit = (file, status) => {
    if (status === null || !fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8');
    return /<\/testsuites>\s*$/.test(text) ? text : null;
  };
  fs.rmSync(junitPath, { force: true });
  fs.rmSync(path.join(stateDir, 'junit-serial.xml'), { force: true }); // INFRA-21 때의 옛 경로
  if (plan.parallel.length) {
    await gate('parallel');
    const t0 = Date.now();
    const r = spawnSync(process.execPath, nodeTestArgs(junitPath, plan.parallel), { cwd: projectDir, stdio: 'inherit' });
    phaseMs.parallel = Date.now() - t0;
    statuses.push(r.status);
    const text = readJunit(junitPath, r.status);
    if (text === null) {
      console.error('\n⛔ parallel 묶음의 junit 결과가 없거나 끝까지 쓰이지 않았습니다. node --test 자체가 실패했습니다(node::runner::parallel로 셉니다).');
      missing.push('parallel');
    } else nodeResults.push(...parseJunit(text, projectDir));
  }
  // [INFRA-23] 따로 묶음은 파일마다 node --test를 부른다 — 파일 사이에서 포트를 기다리고, 한 파일이 실행기째 죽어도 다른 파일 결과가 남는다(V1).
  // junit은 파일마다 다른 경로(실행 토큰 + 순번), 부르기 직전과 읽은 뒤 지운다(Q3, V3·V5). 없으면 node::runner::serial::<파일>(Q2·V4)
  const token = randomBytes(6).toString('hex');
  for (const { file, junit } of serialJunits(plan.serial, stateDir, token)) {
    await gate(file);
    fs.rmSync(junit, { force: true });
    const t0 = Date.now();
    const r = spawnSync(process.execPath, nodeTestArgs(junit, ['--test-concurrency=1', file]), { cwd: projectDir, stdio: 'inherit' });
    phaseMs.serial = (phaseMs.serial ?? 0) + (Date.now() - t0);
    statuses.push(r.status);
    const text = readJunit(junit, r.status);
    fs.rmSync(junit, { force: true });
    if (text === null) {
      console.error(`\n⛔ ${file}의 junit 결과가 없거나 끝까지 쓰이지 않았습니다. node --test 자체가 실패했습니다(node::runner::serial::${file}로 셉니다).`);
      missing.push(`serial::${file}`);
      continue;
    }
    nodeResults.push(...parseJunit(text, projectDir));
  }
  nodeResults.push(...runnerFailures({ problems: plan.problems, missing }));
}
const nodeExit = mergeStatus(statuses) || (plan.problems.length || missing.length ? 1 : 0);

// [INFRA-23] Rust 앞에서도 기다린다 — Rust를 돌리고 Cargo.toml이 있을 때만(V20)
if (runRustTests && fs.existsSync(path.join(projectDir, 'Cargo.toml'))) await gate('rust');
if (waitTotalMs > 0) phaseMs.wait = waitTotalMs;

// [INFRA-17] Rust 테스트: Cargo.toml이나 test/ 아래 .rs가 있을 때만 해당. 해당되는데 못 돌면 고정 키 실패(R1·R3·R4)
const rustT0 = Date.now();
const rust = runRustTests ? runRust({ projectDir, only: rsArgs.length ? rsArgs : null }) : { applicable: false, ran: false, results: [] };
if (runRustTests) phaseMs.rust = Date.now() - rustT0;
const combined = combineRun({ nodeExit, nodeResults, rust });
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
  lastRunPath,
  JSON.stringify(
    // full = 대상 인자 없이 전체를 실행했는가. 큰 단위가 끝날 때 check-method가 이 기록으로 "대기 0"을 확인한다(사례 23)
    // [INFRA-17] full은 Rust가 해당될 때 실제로 돌았을 때만 참(R3). exitCode는 Node·Rust를 합친 값(R14)
    // [INFRA-21] full은 대상 문제·junit 빠진 묶음이 없을 때만(V5). phaseMs = 묶음별 걸린 시간
    { at: new Date().toISOString(), mode: red ? 'red' : 'normal', targets: [...targets, ...rsArgs], full: isFull({ argsGiven: files.length > 0, problems: plan.problems, missing, rust: combined.rust }), exitCode, total: results.length, failed: failedCount, exemptFailed, bigTodo, bigTodoRejected: rejected, rust: combined.rust, serial: plan.serial.length, phaseMs, portLimit: PORT_LIMIT, portWaits },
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
    // [INFRA-21] 대상 문제·junit 빠진 묶음의 고정 키 "실패"는 red 성공이 아니다. 지정한 파일마다 결과가 있어야 한다(V8)
    const absent = redMissing([...plan.parallel, ...plan.serial], nodeResults);
    if (plan.problems.length || missing.length || absent.length) {
      console.error('\n⛔ [red] 실행되지 않은 대상이 있습니다:');
      for (const p of [...plan.problems, ...missing.map((m) => `${m} 묶음 junit 없음`), ...absent.map((f) => `${f}: 결과 없음`)]) console.error(`   - ${p}`);
      bad = true;
    }
    if (nodeResults.length === 0) {
      console.error('\n⛔ [red] 실행된 Node 테스트가 없습니다.');
      bad = true;
    } else if (passed.length) {
      console.error(`\n⛔ [red] 구현 전인데 통과한 테스트가 ${passed.length}개 있습니다. 아무것도 검증하지 않는 테스트일 수 있습니다:`);
      for (const p of passed) console.error(`   - ${p.key}`);
      bad = true;
    }
  }
  // [INFRA-23] 포트 기다림이 상한에 닿은 자리가 있으면 환경 실패일 수 있어 red로 인정하지 않는다(Q1·V10)
  const envProblems = redEnvProblems(portWaits);
  if (envProblems.length) {
    console.error('\n⛔ [red] 연결 포트가 부족한 채로 돌린 대상이 있습니다:');
    for (const p of envProblems) console.error(`   - ${p}`);
    bad = true;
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
if (Object.keys(phaseMs).length) console.log(`ℹ 묶음 시간: ${Object.entries(phaseMs).map(([k, v]) => `${{ parallel: '병렬', serial: '따로', rust: 'Rust', wait: '포트 기다림' }[k]} ${(v / 1000).toFixed(1)}초`).join(' · ')}`);
if (combined.rust.applicable) console.log(`ℹ Rust 테스트: ${combined.rust.ran ? `${combined.rust.total}개, 실패 ${combined.rust.failed}개` : `실행 못 함 — ${combined.rust.reason}`}`);
process.exit(exitCode);
