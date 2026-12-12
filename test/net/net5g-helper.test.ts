// [NET-5g] 등록 도우미의 Parameters SD 쓰기 API(사례 docs/ai/net5g-cases.md G3·G6, 결정 D-G1 (가)).
// 업데이트 길이 새 설치 길과 같은 글자를 남기도록 SD를 "적힌 그대로" 거는 RegSetKeySecurity를 쓰고, 자동 상속 표시를 붙이고
// 하위 키로 번지는 SetSecurityInfo는 도우미에 남지 않는다. 소스와 릴리스 도우미 바이트 둘 다 본다(긍정 전제 함께 — O30).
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
  const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--release', '--bin', 'sumun-svc', '--message-format=json-render-diagnostics'],
    { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let file;
  for (const line of (r.stdout ?? '').split('\n')) {
    if (!line.startsWith('{')) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun-svc' && m.executable) file = m.executable;
  }
  assert.ok(r.status === 0 && file, `도우미 릴리스 빌드 — 종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}`);
  return file;
}

function count(buf, s) {
  const n = Buffer.from(s, 'latin1');
  let c = 0;
  for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  return c;
}

test('g1 G3·G6·D-G1: 도우미 소스의 Parameters SD 쓰기는 RegSetKeySecurity, SetSecurityInfo 0', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/core/svc_setup_win.rs'), 'utf8');
  assert.ok(src.includes('RegGetKeySecurity'), '긍정 전제: 같은 파일이 레지스트리 SD를 읽음(글자 찾기가 동작)');
  assert.ok(src.includes('RegSetKeySecurity'), 'Parameters SD를 RegSetKeySecurity로 씀');
  assert.equal(src.includes('SetSecurityInfo'), false, 'SetSecurityInfo 없음(자동 상속 표시 D:PAI·하위 키 전파)');
});

test('g2 G3·G6·D-G1: 릴리스 도우미 바이트에 RegSetKeySecurity ≥1, SetSecurityInfo 0', () => {
  const rel = fs.readFileSync(releaseExe());
  assert.ok(count(rel, 'RegGetKeySecurity') >= 1, '긍정 전제: 릴리스 도우미가 RegGetKeySecurity를 가져옴');
  assert.ok(count(rel, 'RegSetKeySecurity') >= 1, '릴리스 도우미가 RegSetKeySecurity를 가져옴');
  assert.equal(count(rel, 'SetSecurityInfo'), 0, '릴리스 도우미에 SetSecurityInfo 0');
});
