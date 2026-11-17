// [INFRA-21] 테스트 도우미: 임시 폴더에 실행기(scripts/*.mjs)와 가짜 테스트를 두고 실제로 돌린다.
// 사례: docs/ai/infra21-cases.md
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SCRIPTS = ['test.mjs', 'streak.mjs', 'rust-tests.mjs', 'node-test-args.mjs', 'node-plan.mjs'];

// 가짜 테스트 파일 내용. 시작·끝 시각을 cwd의 ran.log에 남긴다.
// serial: 앱 도우미(../core/_app.mjs)를 import — 실제 앱 테스트와 같은 모양
export function fakeTest(name, { fail = false, serial = false, ms = 300, body = '' } = {}) {
  return [
    serial ? "import { build } from '../core/_app.mjs';" : '',
    "import { test } from 'node:test';",
    "import fs from 'node:fs';",
    `test('${name}', async () => {`,
    serial ? '  build();' : '',
    `  fs.appendFileSync('ran.log', JSON.stringify({ name: '${name}', at: 'start', t: Date.now() }) + '\\n');`,
    body,
    `  await new Promise((r) => setTimeout(r, ${ms}));`,
    `  fs.appendFileSync('ran.log', JSON.stringify({ name: '${name}', at: 'end', t: Date.now() }) + '\\n');`,
    fail ? "  throw new Error('일부러 실패');" : '',
    '});',
    '',
  ].join('\n');
}

// files: { '상대경로': '내용' }. test/core/_app.mjs(가짜 앱 도우미)는 늘 둔다
export function makeProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra21-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  for (const s of SCRIPTS) fs.copyFileSync(path.join(ROOT, 'scripts', s), path.join(dir, 'scripts', s));
  const all = { 'test/core/_app.mjs': 'export function build() {}\n', ...files };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

export function runRunner(dir, args = []) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // 바깥 node --test의 표지가 있으면 안쪽 실행이 보고 방식을 바꾼다
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'test.mjs'), ...args], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
  const read = (f) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      return null;
    }
  };
  let ran = [];
  try {
    ran = fs.readFileSync(path.join(dir, 'ran.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {}
  return {
    status: r.status,
    out: `${r.stdout}\n${r.stderr}`,
    lastRun: read('.claude/state/last-run.json'),
    counts: read('.claude/state/test-streak.json')?.counts ?? {},
    ran,
  };
}

// 이름별 [시작, 끝]
export function spans(ran) {
  const m = {};
  for (const e of ran) (m[e.name] ??= {})[e.at] = e.t;
  return m;
}

export function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
