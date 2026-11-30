// [INFRA-37] check-method가 1MiB(node 기본 maxBuffer)를 넘는 progress.md를 읽는다 — 새 동작(구현 전에는 실패해야 정상)
//   실제 저장소: HEAD의 progress.md가 1,048,576바이트를 넘는 것을 전제로 확인하고, NET-3c 계획 절의 예상(E756~E759)을 읽어 predictions-measured ✅
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const cli = (...args) => {
  try {
    return execFileSync(process.execPath, ['scripts/check-method.mjs', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    return String(e.stdout ?? '');
  }
};

test('INFRA-37: progress.md가 1MiB를 넘어도 계획 절을 읽는다(NET-3c predictions-measured ✅)', () => {
  const size = Number(execFileSync('git', ['cat-file', '-s', 'HEAD:docs/ai/progress.md'], { cwd: ROOT, encoding: 'utf8' }).trim());
  assert.ok(size > 1024 * 1024, `전제: HEAD progress.md가 1MiB를 넘음 — ${size}바이트`);
  const out = cli('--id', 'NET-3c');
  const row = out.split('\n').find((l) => l.startsWith('| predictions-measured |')) ?? '';
  assert.match(row, /\| ✅ \|/, row);
  assert.match(row, /E756/, row);
  assert.doesNotMatch(out, /계획 절 없음/);
});
