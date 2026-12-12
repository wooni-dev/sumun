// [NET-5f] 수집기 릴리스 바이트와 소스(정적) — 사례 docs/ai/net5f-cases.md T5·T10·T16·T17.
// 수집기가 쓰기 비트로 HKLM 키 열기를 처음 시도하므로 "열기·닫기만 있고 키 바꾸기 API는 0"이 이 노드의 경계 검사다(검토자 §3).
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

test('f1 T5·T10: 수집기 릴리스에 링크 확인 글자와 열기·보안 설명자 읽기는 있고 키 바꾸기·지우기·만들기 API는 0', () => {
  const rel = fs.readFileSync(releaseCollector());
  assert.ok(count(rel, 'SymbolicLinkValue') >= 1, '긍정 전제: Security 링크 확인(D-T7)');
  for (const name of ['RegOpenKeyExW', 'RegGetKeySecurity', 'RegCloseKey']) {
    assert.ok(count(rel, name) >= 1, `긍정 전제: 수집기 릴리스에 ${name}`);
  }
  for (const name of ['RegSetKeySecurity', 'RegDeleteKeyW', 'RegDeleteKeyExW', 'RegDeleteTreeW', 'RegCreateKeyExW', 'NtDeleteKey', 'RegRenameKey']) {
    assert.equal(count(rel, name), 0, `수집기 릴리스에 ${name} 0`);
  }
});

test('f2 T16·T17: Security 규칙은 고르는 길 없음, SvcChecked는 SD 판정 뒤 길을 부르고 RegStore는 그 길에 새 판정', () => {
  for (const f of ['src/core/key_acl.rs', 'src/core/reg_store.rs']) {
    const s = src(f);
    for (const bad of ['std::env', 'var_os', 'env::var', 'GetEnvironmentVariable', 'MAXIMUM_ALLOWED', 'cfg(test)', 'cfg(debug_assertions)']) {
      assert.equal(s.includes(bad), false, `${f}에 ${bad} 0`);
    }
  }
  const acl = src('src/core/svc_acl.rs');
  assert.match(acl, /judge_service\(&probe_with\(self\.os\.as_mut\(\), SERVICE_NAME\)\)\?;\s*self\.inner\.check_after_service_sd\(\)/, 'SD 판정 → 안쪽 SCM 뒤 길');
  const reg = src('src/core/reg_store.rs');
  assert.match(reg, /fn check_after_service_sd\(&mut self\)[^{]*\{\s*self\.check_after_scm\(\)/, 'RegStore의 SCM 뒤 길 = check_after_scm');
  assert.match(reg, /fn check_after_scm\(&mut self\)[^{]*\{\s*self\.check_after_scm_with\(&judge_keys_after_scm\)/, 'check_after_scm = 새 판정');
  assert.match(reg, /REG_OPTION_OPEN_LINK/, 'Security 자기 시험에 OPEN_LINK');
  // 긍정 전제: 키 판정만 부르는 길(Store::check)은 그대로 judge_keys
  assert.match(reg, /fn check\(&mut self\)[^{]*\{\s*self\.check_with\(&judge_keys\)/, 'RegStore::check = judge_keys 그대로');
});
