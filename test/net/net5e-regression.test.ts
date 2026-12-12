// [NET-5e] 회귀(구현 전에도 통과해야 정상 — O9): 앱 릴리스에 서비스 조작 글자 0(I34), Tauri가 앱 옆에 넣는 실행 파일 이름(I29),
// 설치 파일을 만드는 makensis 판(I17 — D-I18과 함께 정함: 3.10 이상). 사례 docs/ai/net5-cases.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const makensis = path.join(process.env.LOCALAPPDATA ?? '', 'tauri', 'NSIS', 'makensis.exe');

function releaseApp() {
  const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
  const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--release', '--bin', 'sumun', '--message-format=json-render-diagnostics'],
    { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let file;
  for (const line of (r.stdout ?? '').split('\n')) {
    if (!line.startsWith('{')) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun' && m.executable) file = m.executable;
  }
  assert.ok(r.status === 0 && file, `앱 릴리스 빌드: 종료 ${r.status ?? r.error?.code}`);
  return file;
}
function count(buf, s) {
  const n = Buffer.from(s, 'latin1');
  let c = 0;
  for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  return c;
}

test('r1 I34: 앱 릴리스에 서비스 시작·설정·제어·만들기 API 0', () => {
  const rel = readFileSync(releaseApp());
  assert.ok(count(rel, 'OpenServiceW') >= 1, '긍정 전제: 앱은 서비스 상태를 열어 봄(글자 세기가 서비스 API를 셈)');
  for (const s of ['StartServiceW', 'ChangeServiceConfigW', 'ControlService', 'CreateServiceW']) assert.equal(count(rel, s), 0, `앱 릴리스에 ${s} 0`);
});

test('r2 I29: Cargo [[bin]] 이름 = sumun·sumun-collector·sumun-svc(Tauri 2가 이 이름 그대로 앱 옆에 넣음)', () => {
  const toml = readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
  const bins = [...toml.matchAll(/\[\[bin\]\][^[]*?name\s*=\s*"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(bins, ['sumun', 'sumun-collector', 'sumun-svc']);
});

test('r3 I17: 설치 파일을 만드는 makensis 판 ≥ 3.10', () => {
  const r = spawnSync(makensis, ['-VERSION'], { encoding: 'utf8' });
  const m = (r.stdout ?? '').match(/v(\d+)\.(\d+)/);
  assert.ok(m, `makensis -VERSION 출력: ${r.stdout}`);
  assert.ok(Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 10), `판 ${m[0]} ≥ 3.10`);
});
