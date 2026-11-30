// [NET-3f] 릴리스 수집기 바이트: 키 권한 판정에 쓰는 OS 호출과 서비스 키 경로가 있고, 시험 길(시험 키 앞머리·이름 바꾸기·스스로 흉내)·권한 바꾸기는 없음
// (사례 docs/ai/net3f-cases.md F19, net3e-cases R17).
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

test('F19 릴리스 바이트: 키 보안 설명자 읽기·글자 바꾸기·흉내 확인이 있고, 시험 키 앞머리·이름 바꾸기·스스로 흉내·권한 바꾸기 0', () => {
  const rel = fs.readFileSync(releaseExe());
  for (const must of ['RegGetKeySecurity', 'ConvertSecurityDescriptorToStringSecurityDescriptorW', 'OpenThreadToken',
    String.raw`CurrentControlSet\Services\sumun-collector\Parameters`]) {
    assert.ok(count(rel, must) >= 1, `긍정 전제: 릴리스에 ${must}`);
  }
  for (const never of ['sumun-net3f-test', 'RegRenameKey', 'ImpersonateSelf', 'RegSetKeySecurity', 'SetSecurityDescriptorDacl', 'RegCreateKeyExW']) {
    assert.equal(count(rel, never), 0, `릴리스에 ${never} 0`);
  }
});
