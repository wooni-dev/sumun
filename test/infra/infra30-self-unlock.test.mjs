// [INFRA-30] 새 동작: scripts/self-unlock.mjs — 커밋된 자가 허용 기록이 조건을 모두 맞을 때만 테스트 수정(목록 파일 30분)·멈춤 해제(열쇠 하나)를 연다.
// 사례: docs/ai/infra30-cases.md W3·W4·W5·W12·W13·W18~W20·W23·W25~W27·W32·W33·W35·W36. 임시 git 저장소에 실행기를 복사해 실제 프로세스로 실행한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/self-unlock.mjs');
const MIN = 60_000;

function makeRepo(branch = 'X-1') {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-i30-')));
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  git('config', 'core.autocrlf', 'false');
  put('scripts/self-unlock.mjs', fs.readFileSync(SCRIPT));
  put('docs/ai/purpose-tree.md', '# 목적 나무\n ├ [X-1] 하나 ⬜\n ├ [Y-2] 둘 ⬜\n');
  for (const f of ['test/a.test.ts', 'test/b.test.ts', 'test/c.test.ts', 'test/_h.mjs', 'test/sec/s.test.ts']) put(f, `// ${f}\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'fixture');
  git('checkout', '-q', '-b', `feat/${branch}`);
  const state = (n) => path.join(repo, '.claude', 'state', n);
  const readJson = (n) => (fs.existsSync(state(n)) ? JSON.parse(fs.readFileSync(state(n), 'utf8')) : null);
  const log = () => (fs.existsSync(state('tests-unlock-log.jsonl')) ? fs.readFileSync(state('tests-unlock-log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const record = (name, fields, { commit = true, stage = false } = {}) => {
    const rel = `docs/ai/self-unlock/${name}.md`;
    put(rel, `# 자가 허용 기록\n${Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\n`);
    if (commit || stage) git('add', rel);
    if (commit) git('commit', '-q', '-m', `record ${name}`);
    return rel;
  };
  const run = (rel, env = {}) => {
    const r = spawnSync('node', [path.join(repo, 'scripts', 'self-unlock.mjs'), rel], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } });
    return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
  };
  const setStreak = (counts) => {
    fs.mkdirSync(path.dirname(state('x')), { recursive: true });
    fs.writeFileSync(state('test-streak.json'), JSON.stringify({ counts }));
  };
  return { repo, git, put, state, readJson, log, record, run, setStreak, cleanup: () => fs.rmSync(repo, { recursive: true, force: true }) };
}

const testRec = (o = {}) => ({
  종류: '테스트 수정',
  노드: 'X-1',
  '테스트 파일': 'test/a.test.ts',
  '원래 기대': '포트를 고르는 고정물은 원시 서버',
  '바꿀 기대': '고정물을 다른 실행으로, 단언은 그대로',
  '보안 단언 변경': '아님',
  '검토 에이전트 판정': '승인',
  '검토 에이전트 근거': '단언이 같고 고정물만 다르며 승인된 결정과 맞는다',
  ...o,
});
const stopRec = (o = {}) => ({
  종류: '멈춤 해제',
  노드: 'X-1',
  '멈춘 테스트': 'test/a.test.ts::t1',
  '원인 진단': '포트 경합으로 연결 거부가 나서 기다림이 짧았던 것으로 보인다',
  '다음 접근': '포트를 고른 뒤 듣기 확인을 기다리도록 구현 쪽을 바꾼다',
  ...o,
});
const selfOpen = (h) => (h.readJson('tests-self-unlocked.json')?.until ?? 0) > Date.now();

test('받음: 커밋된 테스트 수정 기록 → 목록 파일만 30분(사용자 허용 파일과 따로), 기록 커밋 해시·self-unlock 줄', () => {
  const h = makeRepo();
  try {
    const rel = h.record('r1', testRec({ '테스트 파일': 'test/a.test.ts, test/b.test.ts' }));
    const head = h.git('rev-parse', 'HEAD');
    const t0 = Date.now();
    const r = h.run(rel);
    const s = h.readJson('tests-self-unlocked.json');
    const left = (s?.until ?? 0) - t0;
    const line = h.log().find((e) => e.kind === 'self-unlock');
    assert.deepEqual(
      [r.status, s?.files, s?.node, s?.recordCommit, left > 29 * MIN && left <= 30 * MIN + 5000, fs.existsSync(h.state('tests-unlocked.json')), line?.record, line?.node, line?.files],
      [0, ['test/a.test.ts', 'test/b.test.ts'], 'X-1', head, true, false, rel, 'X-1', ['test/a.test.ts', 'test/b.test.ts']],
      r.out,
    );
  } finally {
    h.cleanup();
  }
});

test('W12: 커밋 안 됨·staged만·커밋 뒤 작업 트리 바뀜·다른 브랜치에만 있는 기록은 거부', () => {
  const h = makeRepo();
  try {
    const got = [];
    got.push(h.run(h.record('u1', testRec(), { commit: false })));
    got.push(h.run(h.record('u2', testRec(), { commit: false, stage: true })));
    const r3 = h.record('u3', testRec());
    fs.appendFileSync(path.join(h.repo, r3), '- 덧붙임: 나중에 고침\n');
    got.push(h.run(r3));
    h.git('checkout', '-q', '-b', 'other');
    const r4 = h.record('u4', testRec());
    h.git('checkout', '-q', 'feat/X-1');
    got.push(h.run(r4));
    assert.deepEqual([got.map((r) => r.status !== 0), selfOpen(h)], [[true, true, true, true], false], got.map((r) => r.out).join('\n---\n'));
  } finally {
    h.cleanup();
  }
});

test('W3·W13·W26: 같은 기록 두 번째는 거부, 한 노드의 테스트 수정 자가 허용은 2번까지(이름 바꾼 기록도 셈)', () => {
  const h = makeRepo();
  try {
    const r1 = h.record('n1', testRec());
    const a = h.run(r1);
    const again = h.run(r1);
    const b = h.run(h.record('n2', testRec({ '테스트 파일': 'test/b.test.ts' })));
    const c = h.run(h.record('n3', testRec({ '테스트 파일': 'test/c.test.ts' })));
    assert.deepEqual([a.status, again.status !== 0, b.status, c.status !== 0, h.readJson('tests-self-unlocked.json')?.files], [0, true, 0, true, ['test/b.test.ts']], [again.out, c.out].join('\n---\n'));
  } finally {
    h.cleanup();
  }
});

test('W25·W23: 기록의 노드가 지금 브랜치 ID가 아니거나, 목적 나무에 없는 노드면 거부', () => {
  const h = makeRepo();
  const z = makeRepo('Z-9');
  try {
    const a = h.run(h.record('y', testRec({ 노드: 'Y-2' })));
    const b = z.run(z.record('z', testRec({ 노드: 'Z-9' })));
    assert.deepEqual([a.status !== 0, b.status !== 0, selfOpen(h), selfOpen(z)], [true, true, false, false], `${a.out}\n---\n${b.out}`);
  } finally {
    h.cleanup();
    z.cleanup();
  }
});

test('W18·W19: 목록은 HEAD에 그대로 있는 test/ 아래 개별 파일만 — 와일드카드·폴더·표기 변형·장치 파일·없는 파일은 거부', () => {
  const h = makeRepo();
  try {
    const bad = ['test/**', 'test/', 'test', './test/a.test.ts', 'test/x/../a.test.ts', 'test\\a.test.ts', 'TEST/a.test.ts', 'scripts/self-unlock.mjs', '.claude/settings.json', 'test/none.test.ts', 'test/a.test.ts, docs/ai/purpose-tree.md'];
    const opened = bad.filter((f, i) => h.run(h.record(`f${i}`, testRec({ '테스트 파일': f }))).status === 0 || selfOpen(h));
    assert.deepEqual(opened, []);
  } finally {
    h.cleanup();
  }
});

test('W20·W27: 공용 도우미(_로 시작)·test/sec/ 파일·보안 단언 변경 "예"·판정이 승인 아님·근거 없음은 거부, 보안이면 사용자 허용을 안내', () => {
  const h = makeRepo();
  try {
    const helper = h.run(h.record('h', testRec({ '테스트 파일': 'test/_h.mjs' })));
    const sec = h.run(h.record('s', testRec({ '테스트 파일': 'test/sec/s.test.ts' })));
    const yes = h.run(h.record('y', testRec({ '보안 단언 변경': '예' })));
    const hold = h.run(h.record('p', testRec({ '검토 에이전트 판정': '보류' })));
    const noWhy = h.run(h.record('w', testRec({ '검토 에이전트 근거': undefined })));
    assert.deepEqual(
      [helper.status !== 0, sec.status !== 0, yes.status !== 0, /사용자/.test(yes.out), hold.status !== 0, noWhy.status !== 0, selfOpen(h)],
      [true, true, true, true, true, true, false],
      [helper, sec, yes, hold, noWhy].map((r) => r.out).join('\n---\n'),
    );
  } finally {
    h.cleanup();
  }
});

test('멈춤 해제 받음·W33: 3회 이상인 열쇠 하나만 지우고 다른 열쇠는 그대로, self-streak 줄', () => {
  const h = makeRepo();
  try {
    h.setStreak({ 'test/a.test.ts::t1': 3, 'test/b.test.ts::t2': 2 });
    const rel = h.record('s1', stopRec());
    const r = h.run(rel);
    const line = h.log().find((e) => e.kind === 'self-streak');
    assert.deepEqual([r.status, h.readJson('test-streak.json')?.counts, line?.key, line?.record], [0, { 'test/b.test.ts::t2': 2 }, 'test/a.test.ts::t1', rel], r.out);
  } finally {
    h.cleanup();
  }
});

test('W33: 멈추지 않은 열쇠·여러 열쇠·없는 열쇠는 거부하고 셈을 바꾸지 않는다', () => {
  const h = makeRepo();
  try {
    const counts = { 'test/a.test.ts::t1': 3, 'test/b.test.ts::t2': 2 };
    h.setStreak(counts);
    const got = ['test/b.test.ts::t2', 'test/a.test.ts::t1, test/b.test.ts::t2', 'test/z.test.ts::t9'].map((k, i) => h.run(h.record(`k${i}`, stopRec({ '멈춘 테스트': k }))));
    assert.deepEqual([got.map((r) => r.status !== 0), h.readJson('test-streak.json')?.counts], [[true, true, true], counts], got.map((r) => r.out).join('\n---\n'));
  } finally {
    h.cleanup();
  }
});

test('W36·W32·W35: 같은 열쇠는 노드당 한 번, 노드당 멈춤 자가 해제 3번까지, 진단·다음 접근이 20자 미만이면 거부', () => {
  const h = makeRepo();
  try {
    h.setStreak({ 'test/a.test.ts::t1': 3 });
    const first = h.run(h.record('a1', stopRec()));
    h.setStreak({ 'test/a.test.ts::t1': 3 });
    const second = h.run(h.record('a2', stopRec()));
    const keys = ['test/b.test.ts::k1', 'test/b.test.ts::k2', 'test/b.test.ts::k3'];
    h.setStreak(Object.fromEntries(keys.map((k) => [k, 3])));
    const more = keys.map((k, i) => h.run(h.record(`m${i}`, stopRec({ '멈춘 테스트': k }))).status);
    h.setStreak({ 'test/c.test.ts::q': 3 });
    const short = makeRepo();
    short.setStreak({ 'test/c.test.ts::q': 3 });
    const tiny = short.run(short.record('t', stopRec({ '멈춘 테스트': 'test/c.test.ts::q', '원인 진단': '모름' })));
    short.cleanup();
    // first(1) + k1(2) + k2(3) 받음, k3(4번째) 거부
    assert.deepEqual([first.status, second.status !== 0, more, tiny.status !== 0], [0, true, [0, 0, 1], true], [second.out, tiny.out].join('\n---\n'));
  } finally {
    h.cleanup();
  }
});

test('W5: 실행기는 자기 위치의 저장소만 본다 — CLAUDE_PROJECT_DIR로 다른 저장소를 가리켜도 그 저장소 상태는 그대로', () => {
  const a = makeRepo();
  const b = makeRepo();
  try {
    const r = a.run(a.record('e', testRec()), { CLAUDE_PROJECT_DIR: b.repo });
    assert.deepEqual([fs.existsSync(b.state('tests-self-unlocked.json')), selfOpen(a)], [false, true], r.out);
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

test('W4: 실행기는 아무것도 내보내지 않고(export 없음) 명령으로만 쓴다, 긍정 전제 — 파일에 실제 판정 코드가 있다', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8');
  assert.deepEqual([/^\s*export\b/m.test(src), /tests-self-unlocked\.json/.test(src)], [false, true]);
});
