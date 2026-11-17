// [INFRA-21] 앱을 띄우는 테스트 파일은 병렬 묶음 뒤 하나씩 — 새 동작 테스트. 사례: docs/ai/infra21-cases.md (V·Y·Q 번호)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isSerial, planNodeRuns, runnerFailures, redMissing, mergeStatus, isFull } from '../../scripts/node-plan.mjs';
import { fakeTest, makeProject, runRunner, spans, cleanup } from './_runner-fixture.mjs';

// --- 판정 규칙 (Q1·Q2) ---
test('Q1: 앱 도우미(_app.mjs·_direct.mjs)를 import하는 파일만 따로 묶음', () => {
  const yes = [
    "import { build, launchApp } from '../core/_app.mjs';",
    "import { launchApp as sharedLaunchApp } from './_app.mjs';",
    "import { launchDirect } from './_direct.mjs';",
    "import {\n  build,\n  launchApp,\n} from '../core/_app.mjs';",
    "const m = await import('../core/_app.mjs');",
    'import { build } from "../core/_app.mjs";',
  ];
  for (const t of yes) assert.equal(isSerial(t), true, t);
  const no = [
    "import { x } from './_app2.mjs';",
    "import { x } from './my_app.mjs';",
    "import { x } from './_util.mjs';",
    "import { test } from 'node:test';\ntest('a', () => {});",
    '',
  ];
  for (const t of no) assert.equal(isSerial(t), false, t);
});

// --- 대상 펼치기 (V4·V9·V13·V14·V15·Q7·Y1) ---
const ALL = ['test/app/APP-T.test.ts', 'test/app/heavy.test.ts', 'test/app/light.test.ts', 'test/infra/a.test.mjs', 'test/infra/b.test.mjs'];
const SERIAL = new Set(['test/app/APP-T.test.ts', 'test/app/heavy.test.ts']);
const read = (f) => (SERIAL.has(f) ? "import { build } from '../core/_app.mjs';" : "import { test } from 'node:test';");
const ROOTDIR = path.resolve('C:/w/proj');

test('Y1·V4: 인자가 없으면 모든 파일이 정확히 한 번 — 앱 파일은 따로, 나머지는 병렬', () => {
  const p = planNodeRuns({ args: [], all: ALL, read, root: ROOTDIR });
  assert.deepEqual(p.serial, ['test/app/APP-T.test.ts', 'test/app/heavy.test.ts']);
  assert.deepEqual(p.parallel, ['test/app/light.test.ts', 'test/infra/a.test.mjs', 'test/infra/b.test.mjs']);
  assert.deepEqual(p.problems, []);
});

test('V9·V14: 경로 표기(역슬래시·./·절대·대소문자)는 목록의 표기로 맞추고, 중복은 한 번', () => {
  const p = planNodeRuns({
    args: ['test\\app\\heavy.test.ts', './test/app/heavy.test.ts', path.join(ROOTDIR, 'test', 'infra', 'a.test.mjs'), 'TEST/APP/app-t.TEST.ts', 'test/infra/a.test.mjs'],
    all: ALL,
    read,
    root: ROOTDIR,
  });
  assert.deepEqual(p.serial, ['test/app/APP-T.test.ts', 'test/app/heavy.test.ts']);
  assert.deepEqual(p.parallel, ['test/infra/a.test.mjs']);
  assert.deepEqual(p.problems, []);
});

test('V9·F6: glob 인자는 목록 안에서 펼치고 앱 파일은 따로', () => {
  const p = planNodeRuns({ args: ['test/app/*.test.ts'], all: ALL, read, root: ROOTDIR });
  assert.deepEqual(p.serial, ['test/app/APP-T.test.ts', 'test/app/heavy.test.ts']);
  assert.deepEqual(p.parallel, ['test/app/light.test.ts']);
  assert.deepEqual(p.problems, []);
});

test('V13·V15·Q7·F3: 없는 파일·폴더·목록 밖 파일·옵션은 문제로 남기고 실행 대상에 넣지 않음', () => {
  for (const bad of ['test/app/nope.test.ts', 'test/app', 'scripts/probe/x.test.mjs', 'test/core/_app.mjs', '--test-skip-pattern=x', '--test-only', 'C:/elsewhere/test/app/light.test.ts']) {
    const p = planNodeRuns({ args: ['test/infra/a.test.mjs', bad], all: ALL, read, root: ROOTDIR });
    assert.equal(p.problems.length, 1, bad);
    assert.ok(p.problems[0].includes(bad), `${bad}: ${p.problems[0]}`);
    assert.deepEqual(p.parallel, ['test/infra/a.test.mjs'], bad);
    assert.deepEqual(p.serial, [], bad);
  }
});

// --- 고정 키 실패·red·종료 코드·full (V5·V6·V7·V8·Q5) ---
test('V7·Q5: 대상 문제와 junit 없는 묶음은 고정 키 실패', () => {
  const r = runnerFailures({ problems: ['대상 x: 없음'], missing: ['serial'] });
  assert.deepEqual(r.map((x) => [x.key, x.failed]), [['node::targets', true], ['node::runner::serial', true]]);
  assert.match(r[0].message, /대상 x/);
  const both = runnerFailures({ problems: [], missing: ['parallel', 'serial'] });
  assert.deepEqual(both.map((x) => x.key), ['node::runner::parallel', 'node::runner::serial']);
  assert.deepEqual(runnerFailures({ problems: [], missing: [] }), []);
});

test('V8: red는 지정한 파일마다 결과가 있어야 함(로드 실패 키도 결과)', () => {
  const results = [{ key: 'test/a/x.test.mjs::t1', failed: true }, { key: 'test/a/z.test.mjs::test/a/z.test.mjs', failed: true }];
  assert.deepEqual(redMissing(['test/a/x.test.mjs', 'test/a/y.test.mjs', 'test/a/z.test.mjs'], results), ['test/a/y.test.mjs']);
  assert.deepEqual(redMissing(['test/a/x.test.mjs'], results), []);
});

test('V6: 실행한 묶음 중 하나라도 0이 아니거나 null이면 0이 아님(실행 안 한 묶음은 undefined)', () => {
  assert.notEqual(mergeStatus([0, 1]), 0);
  assert.notEqual(mergeStatus([1, 0]), 0);
  assert.notEqual(mergeStatus([0, null]), 0);
  assert.notEqual(mergeStatus([undefined, 2]), 0);
  assert.equal(mergeStatus([0, 0]), 0);
  assert.equal(mergeStatus([0, undefined]), 0);
});

test('V5: full은 인자 없음·문제 없음·junit 빠짐 없음·Rust가 해당되면 돈 경우만', () => {
  const ok = { argsGiven: false, problems: [], missing: [], rust: { applicable: true, ran: true } };
  assert.equal(isFull(ok), true);
  assert.equal(isFull({ ...ok, rust: { applicable: false, ran: false } }), true);
  assert.equal(isFull({ ...ok, argsGiven: true }), false);
  assert.equal(isFull({ ...ok, problems: ['x'] }), false);
  assert.equal(isFull({ ...ok, missing: ['serial'] }), false);
  assert.equal(isFull({ ...ok, rust: { applicable: true, ran: false } }), false);
});

// --- 실제 실행기 (임시 폴더) ---
test('요구·Q3: 앱 파일은 병렬 묶음이 끝난 뒤 하나씩 — 서로 겹치지 않고, 안내 줄이 나옴', () => {
  const dir = makeProject({
    'test/a/l1.test.mjs': fakeTest('l1'),
    'test/a/l2.test.mjs': fakeTest('l2'),
    'test/app/s1.test.mjs': fakeTest('s1', { serial: true }),
    'test/app/s2.test.mjs': fakeTest('s2', { serial: true }),
  });
  try {
    const r = runRunner(dir);
    const s = spans(r.ran);
    assert.deepEqual(Object.keys(s).sort(), ['l1', 'l2', 's1', 's2'], r.out); // 전제: 넷 다 돌았다
    const lightEnd = Math.max(s.l1.end, s.l2.end);
    assert.ok(s.s1.start >= lightEnd && s.s2.start >= lightEnd, `따로 묶음이 병렬 묶음보다 먼저 시작: ${JSON.stringify(s)}`);
    const [a, b] = [s.s1, s.s2].sort((x, y) => x.start - y.start);
    assert.ok(b.start >= a.end, `따로 묶음끼리 겹침: ${JSON.stringify(s)}`);
    assert.match(r.out, /따로 실행\(하나씩\): 2개/);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.lastRun.full, true);
    assert.equal(r.lastRun.total, 4);
  } finally {
    cleanup(dir);
  }
});

test('V11·Q6: 실행 도중의 last-run은 "진행 중"(full false)', () => {
  const body = "  let v = null; try { v = JSON.parse(fs.readFileSync('.claude/state/last-run.json', 'utf8')); } catch {} fs.writeFileSync('seen.json', JSON.stringify(v));";
  const dir = makeProject({ 'test/a/peek.test.mjs': fakeTest('peek', { body }) });
  try {
    const r = runRunner(dir);
    const seen = JSON.parse(fs.readFileSync(path.join(dir, 'seen.json'), 'utf8'));
    assert.ok(seen, '실행 도중 last-run.json이 없음');
    assert.equal(seen.running, true);
    assert.equal(seen.full, false);
    assert.equal(r.lastRun.running, undefined, '끝난 뒤에는 진행 중 표시가 없어야 함');
    assert.equal(r.lastRun.full, true);
  } finally {
    cleanup(dir);
  }
});

test('V8·F3: red에서 없는 파일을 섞으면 red 실패', () => {
  const dir = makeProject({ 'test/a/f.test.mjs': fakeTest('f', { fail: true, ms: 10 }) });
  try {
    const ok = runRunner(dir, ['--red', 'test/a/f.test.mjs']);
    assert.equal(ok.status, 0, ok.out); // 전제: 있는 파일만이면 red 성공
    const r = runRunner(dir, ['--red', 'test/a/f.test.mjs', 'test/a/nope.test.mjs']);
    assert.notEqual(r.status, 0, r.out);
  } finally {
    cleanup(dir);
  }
});

test('V7·Q7·F3: 대상 문제는 고정 키 실패로 세고 나머지 결과도 셈', () => {
  const dir = makeProject({ 'test/a/f.test.mjs': fakeTest('f', { fail: true, ms: 10 }) });
  try {
    const r = runRunner(dir, ['test/a/f.test.mjs', 'test/a/nope.test.mjs']);
    assert.notEqual(r.status, 0, r.out);
    assert.equal(r.counts['test/a/f.test.mjs::f'], 1, JSON.stringify(r.counts));
    assert.equal(r.counts['node::targets'], 1, JSON.stringify(r.counts));
    assert.equal(r.lastRun.full, false);
  } finally {
    cleanup(dir);
  }
});

test('V9·F5: 대소문자를 바꾼 경로로 돌려도 셈 키는 같음', () => {
  const dir = makeProject({ 'test/a/f.test.mjs': fakeTest('f', { fail: true, ms: 10 }) });
  try {
    runRunner(dir, ['test/a/f.test.mjs']);
    const r = runRunner(dir, ['TEST/A/F.test.mjs']);
    assert.deepEqual(r.counts, { 'test/a/f.test.mjs::f': 2 }, r.out);
  } finally {
    cleanup(dir);
  }
});
