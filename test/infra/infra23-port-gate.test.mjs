// [INFRA-23] 연결 포트 기다림: 동적 포트 세기, 기다림(상한·실패), 따로 묶음 파일마다 junit, red 거부, last-run 기록
// 사례·결정: docs/ai/infra23-cases.md (V·Q·Y·F)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseDynamicPorts, waitForPorts, serialJunits, redEnvProblems } from '../../scripts/node-plan.mjs';
import { makeProject, fakeTest, runRunner, cleanup } from './_runner-fixture.mjs';

const NETSTAT = [
  '',
  '활성 연결',
  '',
  '  프로토콜  로컬 주소              외부 주소              상태            PID',
  '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1234',
  '  TCP    127.0.0.1:52000        127.0.0.1:30000        TIME_WAIT       0',
  '  TCP    127.0.0.1:52000        127.0.0.1:30001        TIME_WAIT       0',
  '  TCP    127.0.0.1:30000        127.0.0.1:52001        TIME_WAIT       0',
  '  TCP    192.168.0.5:60000      1.2.3.4:443            ESTABLISHED     99',
  '  TCP    0.0.0.0:49152          0.0.0.0:0              LISTENING       5',
  '  TCP    127.0.0.1:65535        127.0.0.1:30002        CLOSE_WAIT      7',
  '  TCP    127.0.0.1:49151        127.0.0.1:30003        TIME_WAIT       0',
  '  UDP    0.0.0.0:55555          *:*                                    8',
  '  TCP    [::1]:55000            [::1]:30000            TIME_WAIT       0',
  '  TCP    [::]:49153             [::]:0                 LISTENING       4',
  '  TCP    [fe80::1%12]:56000     [fe80::2%12]:445       ESTABLISHED     4',
  '  TCP    [::1]:52000            [::1]:30005            TIME_WAIT       0',
  '',
].join('\r\n');

test('Q4·Q5·F6·V23~V25: 로컬 포트가 동적 범위(49152~65535)인 서로 다른 포트 수 — 모든 상태, IPv4·IPv6, 받는 쪽·UDP·범위 밖 제외', () => {
  const r = parseDynamicPorts(NETSTAT);
  assert.equal(r.ok, true, JSON.stringify(r));
  // 52000(v4 두 줄 + v6 한 줄 → 하나), 60000, 49152, 65535, 55000, 49153, 56000
  assert.equal(r.ports, 7);
});

test('Q7·V21: 비었거나 TCP 줄이 없거나 문자열이 아니면 실패로 — 0으로 보지 않음', () => {
  for (const t of ['', '\r\n', '오류: 알 수 없는 옵션\r\n', null, undefined]) {
    const r = parseDynamicPorts(t);
    assert.equal(r.ok, false, `${JSON.stringify(t)} → ${JSON.stringify(r)}`);
    assert.equal(typeof r.reason, 'string');
    assert.notEqual(r.reason, '');
  }
});

// 가짜 시계·측정: sleep(ms)가 시계를 앞으로 민다
function fake(seq) {
  let t = 0;
  let i = 0;
  const calls = { measure: 0, sleep: 0 };
  return {
    calls,
    now: () => t,
    sleep: async (ms) => { calls.sleep++; t += ms; },
    measure: () => { calls.measure++; const v = seq[Math.min(i++, seq.length - 1)]; return typeof v === 'number' ? { ok: true, ports: v } : v; },
  };
}
const OPTS = { limit: 1000, capMs: 150_000, budgetMs: 600_000, stepMs: 5_000 };

test('Q8: 기준보다 많으면 줄 때까지 5초 간격으로 기다림 — 처음·끝 값과 기다린 시간', async () => {
  const f = fake([5000, 5000, 300]);
  const r = await waitForPorts({ ...OPTS, measure: f.measure, now: f.now, sleep: f.sleep });
  assert.deepEqual({ from: r.from, to: r.to, waitedMs: r.waitedMs, capped: r.capped, failed: r.failed }, { from: 5000, to: 300, waitedMs: 10_000, capped: false, failed: false });
  assert.equal(f.calls.measure, 3);
});

test('Q8: 처음부터 기준 이하면 기다리지 않음(측정값은 남김)', async () => {
  const f = fake([300]);
  const r = await waitForPorts({ ...OPTS, measure: f.measure, now: f.now, sleep: f.sleep });
  assert.deepEqual({ from: r.from, to: r.to, waitedMs: r.waitedMs, capped: r.capped, failed: r.failed }, { from: 300, to: 300, waitedMs: 0, capped: false, failed: false });
  assert.equal(f.calls.sleep, 0);
});

test('Q1·Q8·V15·V16: 줄지 않으면 자리 상한(capMs)에서 멈추고 capped — 진행 여부로 일찍 포기하지 않음', async () => {
  const f = fake([5000]);
  const r = await waitForPorts({ ...OPTS, capMs: 20_000, measure: f.measure, now: f.now, sleep: f.sleep });
  assert.equal(r.capped, true);
  assert.equal(r.failed, false);
  assert.equal(r.waitedMs, 20_000);
  assert.equal(r.to, 5000);
  assert.ok(f.calls.measure <= 6, `측정 ${f.calls.measure}번`);
});

test('Q8·V15: 남은 전체 시간(budgetMs)이 자리 상한보다 작으면 그것까지만', async () => {
  const f = fake([5000]);
  const r = await waitForPorts({ ...OPTS, budgetMs: 10_000, measure: f.measure, now: f.now, sleep: f.sleep });
  assert.equal(r.capped, true);
  assert.equal(r.waitedMs, 10_000);
});

test('Q7·V21: 처음 측정이 실패하면 기다리지 않고 failed와 이유', async () => {
  const f = fake([{ ok: false, reason: 'netstat 실패' }]);
  const r = await waitForPorts({ ...OPTS, measure: f.measure, now: f.now, sleep: f.sleep });
  assert.equal(r.failed, true);
  assert.equal(r.reason, 'netstat 실패');
  assert.equal(r.capped, false);
  assert.equal(r.waitedMs, 0);
  assert.equal(f.calls.sleep, 0);
});

test('Q7: 기다리는 도중 측정이 실패하면 거기서 멈춤', async () => {
  const f = fake([5000, { ok: false, reason: '시간 초과' }, 300]);
  const r = await waitForPorts({ ...OPTS, measure: f.measure, now: f.now, sleep: f.sleep });
  assert.equal(r.failed, true);
  assert.equal(r.reason, '시간 초과');
  assert.equal(r.from, 5000);
  assert.equal(r.waitedMs, 5_000);
  assert.equal(f.calls.measure, 2);
});

test('Q3·V3·V5: 따로 묶음 파일마다 다른 junit 경로 — 상태 폴더 안, 실행 토큰 포함, 파일 순서', () => {
  const dir = path.join('D:', 'x', '.claude', 'state');
  const files = ['test/app/a.test.ts', 'test/app/b.test.ts', 'test/core/c.test.ts'];
  const a = serialJunits(files, dir, 'tok123');
  assert.equal(a.length, 3);
  assert.deepEqual(a.map((x) => x.file), files);
  assert.equal(new Set(a.map((x) => x.junit)).size, 3);
  for (const x of a) {
    assert.equal(path.dirname(x.junit), dir);
    assert.ok(path.basename(x.junit).includes('tok123'), x.junit);
  }
  const b = serialJunits(files, dir, 'other9');
  assert.notEqual(a[0].junit, b[0].junit, '토큰이 다르면 경로도 다름');
});

test('Q1·V10: red는 상한에 닿은 자리가 있으면 거부(측정 실패만은 경고)', () => {
  const p = redEnvProblems([
    { label: 'parallel', from: 10, to: 10, waitedMs: 0, capped: false, failed: false },
    { label: 'test/app/x.test.ts', from: 5000, to: 4000, waitedMs: 150_000, capped: true, failed: false },
    { label: 'rust', failed: true, capped: false, reason: 'netstat 실패' },
  ]);
  assert.equal(p.length, 1, JSON.stringify(p));
  assert.ok(p[0].includes('test/app/x.test.ts'), p[0]);
  assert.deepEqual(redEnvProblems([{ label: 'parallel', capped: false, failed: true, reason: 'x' }]), []);
});

test('Q9·Q12·Q3: 실행기 — 병렬 앞·따로 파일마다 portWaits 기록(이 PC에서 측정 성공), 따로 junit은 남지 않음', () => {
  const dir = makeProject({
    'test/a.test.mjs': fakeTest('a'),
    'test/app/b.test.mjs': fakeTest('b', { serial: true }),
    'test/app/c.test.mjs': fakeTest('c', { serial: true }),
  });
  try {
    const r = runRunner(dir);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.lastRun?.full, true, '긍정 전제: 전체 실행');
    const w = r.lastRun?.portWaits;
    assert.ok(Array.isArray(w), `portWaits 있음: ${JSON.stringify(r.lastRun)}`);
    assert.deepEqual(w.map((x) => x.label), ['parallel', 'test/app/b.test.mjs', 'test/app/c.test.mjs']);
    for (const x of w) {
      assert.equal(x.failed, false, `측정 성공(Windows): ${JSON.stringify(x)}`);
      assert.equal(typeof x.from, 'number');
      assert.equal(typeof x.to, 'number');
      assert.equal(typeof x.waitedMs, 'number');
    }
    assert.equal(r.lastRun.portLimit, 1000);
    const left = fs.readdirSync(path.join(dir, '.claude', 'state')).filter((n) => n.startsWith('junit-serial'));
    assert.deepEqual(left, [], '따로 묶음 junit은 읽은 뒤 지움');
  } finally {
    cleanup(dir);
  }
});

test('Q2·V1·V4: 따로 묶음 파일 하나가 실행기째 죽어도 다른 파일 결과는 남고, 그 파일만 고정 키 실패·full 거짓', () => {
  const dir = makeProject({
    'test/app/b.test.mjs': fakeTest('b', { serial: true }),
    'test/app/c.test.mjs': fakeTest('c', { serial: true, body: "  process.kill(process.ppid, 'SIGKILL');" }),
  });
  try {
    const r = runRunner(dir);
    assert.notEqual(r.status, 0, '긍정 전제: 실패로 끝남');
    assert.equal(r.lastRun?.full, false);
    assert.equal(r.counts['node::runner::serial::test/app/c.test.mjs'], 1, `셈: ${JSON.stringify(r.counts)}`);
    assert.equal(r.counts['node::runner::serial'], undefined);
    assert.equal(r.lastRun.failed >= 1, true);
    assert.equal(r.lastRun.total, 2, `b의 결과 1 + c의 고정 키 1: ${JSON.stringify(r.lastRun)}`);
  } finally {
    cleanup(dir);
  }
});
