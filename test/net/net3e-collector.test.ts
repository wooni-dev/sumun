// [NET-3e] 릴리스 수집기 바이트: 기록은 서비스 Parameters 값 하나에만 — 키 만들기·권한 바꾸기·Flush·펼치는 판독기·시험 저장소 글자 없음
// (사례 docs/ai/net3e-cases.md R3·R5·R6(K6)·R12·R17, net3c-cases C20·C24).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');

function releaseExe() {
  const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
  const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--release', '--bin', 'sumun-collector', '--message-format=json-render-diagnostics'],
    { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let file;
  for (const line of (r.stdout ?? '').split('\n')) {
    if (!line.startsWith('{')) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun-collector' && m.executable) file = m.executable;
  }
  assert.ok(r.status === 0 && file, `릴리스 빌드 — 종료 ${r.status}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}`);
  return file;
}

function count(buf, s) {
  const n = Buffer.from(s, 'latin1');
  let c = 0;
  for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  return c;
}

test('R3·R5·R12·R17 릴리스 바이트: 서비스 Parameters 값 읽기·쓰기만, 키 만들기·권한 바꾸기·Flush·펼침·시험 저장소 0', () => {
  const rel = fs.readFileSync(releaseExe());
  for (const must of ['RegOpenKeyExW', 'RegQueryValueExW', 'RegSetValueExW', String.raw`CurrentControlSet\Services\sumun-collector\Parameters`, 'LastSessions']) {
    assert.ok(count(rel, must) >= 1, `긍정 전제: 릴리스에 ${must}`);
  }
  for (const never of ['RegCreateKeyExW', 'RegCreateKeyW', 'RegCreateKeyTransactedW', 'RegSetKeySecurity', 'RegFlushKey', 'RegGetValueW', 'RegDeleteTreeW',
    'sumun-net3e-test', String.raw`Software\sumun`, 'HKEY_CURRENT_USER']) {
    assert.equal(count(rel, never), 0, `릴리스에 ${never} 0`);
  }
});
