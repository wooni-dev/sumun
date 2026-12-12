// [NET-5c] 회귀(구현 전에도 통과해야 정상 — O9): 수집기 릴리스(LOCAL SERVICE로 도는 실행 파일)에 등록·강제 종료 API가 들어가지 않는다
// (사례 docs/ai/net5-cases.md I19 — 등록 코드는 따로 실행 파일 sumun-svc에만, D-I1 (다)). 같은 라이브러리를 쓰므로 링크가 끌어오지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');

function releaseCollector() {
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
  assert.ok(r.status === 0 && file, `수집기 릴리스 빌드: 종료 ${r.status ?? r.error?.code}`);
  return file;
}

function count(buf, s) {
  const n = Buffer.from(s, 'latin1');
  let c = 0;
  for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  return c;
}

// TerminateProcess는 넣지 않는다: 지금 수집기 릴리스에 이미 1번 있다(src/에는 없음 — 표준 라이브러리·의존성 쪽 [추측], 2026-12-12 구현 전 실행에서 확인)
test('r1 I19: 수집기 릴리스 바이트에 서비스 등록·키 만들기·서비스 제어 API 0', () => {
  const rel = fs.readFileSync(releaseCollector());
  assert.ok(count(rel, 'StartServiceCtrlDispatcherW') >= 1, '긍정 전제: 글자 세기가 가져온 서비스 API를 셈');
  for (const name of ['CreateServiceW', 'DeleteService', 'ChangeServiceConfig2W', 'ChangeServiceConfigW', 'SetServiceObjectSecurity', 'RegCreateKeyExW', 'RegDeleteValueW', 'ControlService']) {
    assert.equal(count(rel, name), 0, `수집기 릴리스에 ${name} 0`);
  }
});
