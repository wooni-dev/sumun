// [INFRA-21] 회귀 — 묶음을 나눠도 지금처럼 동작해야 하는 것. 사례: docs/ai/infra21-cases.md (Y·V 번호)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nodeTestArgs } from '../../scripts/node-test-args.mjs';
import { fakeTest, makeProject, runRunner, spans, cleanup } from './_runner-fixture.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('Y11·V10: nodeTestArgs 모양 그대로', () => {
  assert.deepEqual(nodeTestArgs('J', ['a', 'b']), ['--test', '--test-force-exit', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=junit', '--test-reporter-destination=J', 'a', 'b']);
});

test('V10·V12: 진입점은 scripts/test.mjs 하나, Node 호출은 모두 nodeTestArgs를 거침', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.test, 'node scripts/test.mjs');
  assert.equal(pkg.scripts['test:red'], 'node scripts/test.mjs --red');
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'test.mjs'), 'utf8');
  const calls = [...src.matchAll(/spawnSync\(\s*process\.execPath\s*,\s*([^\n]*)/g)].map((m) => m[1]);
  assert.ok(calls.length >= 1, '전제: Node 호출을 찾음');
  for (const c of calls) assert.match(c, /^nodeTestArgs\(/, c);
});

test('Y1: 인자 없이 돌리면 모든 파일이 정확히 한 번, full true', () => {
  const dir = makeProject({
    'test/a/l1.test.mjs': fakeTest('l1', { ms: 10 }),
    'test/b/l2.test.ts': fakeTest('l2', { ms: 10 }),
    'test/app/s1.test.mjs': fakeTest('s1', { serial: true, ms: 10 }),
  });
  try {
    const r = runRunner(dir);
    assert.deepEqual(r.ran.filter((e) => e.at === 'start').map((e) => e.name).sort(), ['l1', 'l2', 's1'], r.out);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.lastRun.total, 3);
    assert.equal(r.lastRun.failed, 0);
    assert.equal(r.lastRun.full, true);
  } finally {
    cleanup(dir);
  }
});

test('V3·Y3: 앱 파일만 지정하면 그것만 돌고 test/ 밖 파일은 돌지 않음', () => {
  const dir = makeProject({
    'test/app/s1.test.mjs': fakeTest('s1', { serial: true, ms: 10 }),
    'test/a/l1.test.mjs': fakeTest('l1', { ms: 10 }),
    'scripts/probe/x.test.mjs': fakeTest('stray', { ms: 10 }),
    'other.test.mjs': fakeTest('root', { ms: 10 }),
  });
  try {
    const r = runRunner(dir, ['test/app/s1.test.mjs']);
    assert.deepEqual(r.ran.filter((e) => e.at === 'start').map((e) => e.name), ['s1'], r.out);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.lastRun.full, false);
  } finally {
    cleanup(dir);
  }
});

test('Y2: 가벼운 파일만 지정하면 앱 파일은 돌지 않고, 안 돈 테스트의 셈은 그대로', () => {
  const dir = makeProject({
    'test/a/l1.test.mjs': fakeTest('l1', { ms: 10 }),
    'test/app/s1.test.mjs': fakeTest('s1', { serial: true, fail: true, ms: 10 }),
  });
  try {
    runRunner(dir, ['test/app/s1.test.mjs']);
    const r = runRunner(dir, ['test/a/l1.test.mjs']);
    assert.deepEqual(r.ran.filter((e) => e.at === 'start').map((e) => e.name), ['s1', 'l1'], r.out);
    assert.deepEqual(r.counts, { 'test/app/s1.test.mjs::s1': 1 });
    assert.equal(r.status, 0, r.out);
  } finally {
    cleanup(dir);
  }
});

test('V1·Y4·Y15: 가벼운 파일 실패 + 앱 파일 통과 → 실패가 셈·종료 코드에 남음', () => {
  const dir = makeProject({
    'test/a/f.test.mjs': fakeTest('f', { fail: true, ms: 10 }),
    'test/app/s1.test.mjs': fakeTest('s1', { serial: true, ms: 10 }),
  });
  try {
    const r = runRunner(dir);
    assert.notEqual(r.status, 0, r.out);
    assert.equal(r.lastRun.total, 2);
    assert.equal(r.lastRun.failed, 1);
    assert.deepEqual(r.counts, { 'test/a/f.test.mjs::f': 1 });
  } finally {
    cleanup(dir);
  }
});

test('V6·Y9: 앱 파일 실패 + 가벼운 파일 통과 → 종료 코드 0 아님', () => {
  const dir = makeProject({
    'test/a/l1.test.mjs': fakeTest('l1', { ms: 10 }),
    'test/app/s1.test.mjs': fakeTest('s1', { serial: true, fail: true, ms: 10 }),
  });
  try {
    const r = runRunner(dir);
    assert.notEqual(r.status, 0, r.out);
    assert.equal(r.lastRun.failed, 1);
    assert.deepEqual(r.counts, { 'test/app/s1.test.mjs::s1': 1 });
  } finally {
    cleanup(dir);
  }
});

test('Y8: 앱 파일의 같은 테스트가 3회 연속 실패하면 멈춤 안내', () => {
  const dir = makeProject({ 'test/app/s1.test.mjs': fakeTest('s1', { serial: true, fail: true, ms: 10 }) });
  try {
    runRunner(dir);
    const second = runRunner(dir);
    assert.doesNotMatch(second.out, /연속 실패했습니다/); // 전제: 2회째는 아직
    const r = runRunner(dir);
    assert.match(r.out, /3회 연속 실패했습니다/);
    assert.equal(r.counts['test/app/s1.test.mjs::s1'], 3);
  } finally {
    cleanup(dir);
  }
});

test('Y5: red — 앱 파일이 모두 실패면 성공, 통과가 있으면 그 키를 보이고 실패', () => {
  const dir = makeProject({
    'test/app/sf.test.mjs': fakeTest('sf', { serial: true, fail: true, ms: 10 }),
    'test/app/sp.test.mjs': fakeTest('sp', { serial: true, ms: 10 }),
  });
  try {
    const ok = runRunner(dir, ['--red', 'test/app/sf.test.mjs']);
    assert.equal(ok.status, 0, ok.out);
    const bad = runRunner(dir, ['--red', 'test/app/sf.test.mjs', 'test/app/sp.test.mjs']);
    assert.notEqual(bad.status, 0, bad.out);
    assert.match(bad.out, /test\/app\/sp\.test\.mjs::sp/);
  } finally {
    cleanup(dir);
  }
});

test('Y12: 앱 파일이 없으면 따로 실행 안내가 없음', () => {
  const dir = makeProject({ 'test/a/l1.test.mjs': fakeTest('l1', { ms: 10 }) });
  try {
    const r = runRunner(dir);
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(r.out, /따로 실행/);
    assert.deepEqual(Object.keys(spans(r.ran)), ['l1']);
  } finally {
    cleanup(dir);
  }
});
