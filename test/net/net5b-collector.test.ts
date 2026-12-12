// [NET-5b] 수집기 릴리스 바이트와 소스(정적) — 사례 docs/ai/net5b-cases.md S13·S14·S17·S19.
// 수집기(LOCAL SERVICE)에 SCM 호출이 처음 들어가므로 "질의는 있고 바꾸기는 0"이 이 노드의 경계 검사다.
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

const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('c1 S13·S17: 수집기 릴리스에 SCM 질의 API는 있고 서비스 바꾸기·제어 API는 0', () => {
  const rel = fs.readFileSync(releaseCollector());
  for (const name of ['QueryServiceObjectSecurity', 'OpenServiceW', 'OpenSCManagerW', 'CloseServiceHandle']) {
    assert.ok(count(rel, name) >= 1, `긍정 전제: 수집기 릴리스에 ${name}`);
  }
  for (const name of ['ChangeServiceConfigW', 'ChangeServiceConfig2W', 'SetServiceObjectSecurity', 'CreateServiceW', 'DeleteService', 'ControlService', 'StartServiceW']) {
    assert.equal(count(rel, name), 0, `수집기 릴리스에 ${name} 0`);
  }
});

test('c2 S17·S19: SCM 질의는 이 PC(기계 이름 없음)·환경 변수 0, 서비스 저장소는 모두 SD 확인으로 감쌈', () => {
  const q = src('src/core/svc_query_win.rs');
  assert.match(q, /OpenSCManagerW\(\s*(std::ptr::)?null(_mut)?\(\)\s*,\s*(std::ptr::)?null(_mut)?\(\)/, '기계 이름·DB 이름 null');
  for (const f of ['src/core/svc_query_win.rs', 'src/core/svc_acl.rs']) {
    const s = src(f);
    for (const bad of ['std::env', 'var_os', 'env::var', 'GetEnvironmentVariable', 'ChangeServiceConfig', 'SetServiceObjectSecurity', 'ControlService', 'StartServiceW', 'DeleteService', 'MAXIMUM_ALLOWED']) {
      assert.equal(s.includes(bad), false, `${f}에 ${bad} 0`);
    }
  }
  const w = src('src/core/svc_win.rs');
  const all = (w.match(/RegStore::service\(\)/g) ?? []).length;
  const wrapped = (w.match(/SvcChecked::new\(Box::new\(WinScm\), Box::new\(RegStore::service\(\)\)\)/g) ?? []).length;
  assert.ok(wrapped >= 1, `긍정 전제: 감싼 서비스 저장소 ${wrapped}`);
  assert.equal(all, wrapped, `svc_win의 RegStore::service() ${all}곳 모두 SvcChecked로 감쌈(${wrapped})`);
});
