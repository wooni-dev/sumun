// [NET-5c] 등록 도우미 실행 파일 sumun-svc(사례 docs/ai/net5-cases.md I16·I17·I19, D-I14~D-I16).
// 일반 권한으로만 돈다: 바꾼 것 0을 `sc query sumun-collector`(1060 그대로)로 본다. 도우미는 자기 폴더가 기본 폴더가 아니면
// SCM을 열기 전에 종료 코드 3으로 끝나므로, 이 시험이 실제 서비스를 만들 수 없다(관리자도 아님).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const EXIT_ARGS = 2;
const EXIT_PLACE = 3;
const SC = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'sc.exe');

const builds = {};
function exe(release) {
  const key = release ? 'release' : 'debug';
  if (!builds[key]) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', ...(release ? ['--release'] : []), '--bin', 'sumun-svc', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let file;
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun-svc' && m.executable) file = m.executable;
    }
    builds[key] = { status: r.status, file, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  const b = builds[key];
  assert.ok(b.status === 0 && b.file, `도우미 빌드(${key}) — ${b.detail}`);
  return b.file;
}

function count(buf, s) {
  const n = Buffer.from(s, 'latin1');
  let c = 0;
  for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  return c;
}

// 서비스 상태 질의 종료 코드(1060 = 없음)
const query = () => spawnSync(SC, ['query', 'sumun-collector'], { encoding: 'utf8' }).status;
const run = (file, args, env = process.env) => spawnSync(file, args, { encoding: 'utf8', env, timeout: 30000 });

test('h1 I19: 동사 밖 인자는 종료 코드 2, 서비스 그대로', () => {
  const before = query();
  assert.equal(before, 1060, '전제: 이 PC에 sumun-collector 서비스 없음(NET-5d 전)');
  for (const release of [false, true]) {
    for (const args of [[], ['Install'], ['--install'], ['/install'], ['install', 'C:\\x'], ['update'], ['install', 'install'], ['']]) {
      const r = run(exe(release), args);
      assert.equal(r.status, EXIT_ARGS, `${release ? '릴리스' : '디버그'} ${JSON.stringify(args)} → 2 (받은 값 ${r.status ?? r.error?.code})`);
    }
  }
  assert.equal(query(), before, '바꾼 것 0');
});

test('h2 I1·I19: 동사 셋을 기본 폴더 밖(target)에서 → 종료 코드 3, 서비스 그대로', () => {
  for (const release of [false, true]) {
    for (const verb of ['install', 'uninstall', 'stop']) {
      const r = run(exe(release), [verb]);
      assert.equal(r.status, EXIT_PLACE, `${release ? '릴리스' : '디버그'} ${verb} → 3 (받은 값 ${r.status ?? r.error?.code})`);
    }
  }
  assert.equal(query(), 1060, '서비스 없음 그대로');
});

test('h3 I16: 환경 변수 ProgramFiles·ProgramW6432·SystemRoot·PATH를 복사본 위 폴더로 바꿔도 자리 판정은 그대로(3)', () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sumun-net5c-'));
  try {
    const dir = path.join(T, 'sumun');
    fs.mkdirSync(dir);
    const copy = path.join(dir, 'sumun-svc.exe');
    fs.copyFileSync(exe(true), copy);
    const env = { ...process.env, ProgramFiles: T, ProgramW6432: T, 'ProgramFiles(x86)': T, SystemRoot: T, windir: T, PATH: T, TEMP: T, TMP: T };
    const r = run(copy, ['install'], env);
    assert.equal(r.status, EXIT_PLACE, `환경 변수를 따르지 않음 → 3 (받은 값 ${r.status ?? r.error?.code}; 1이면 자리를 통과해 SCM까지 감)`);
    assert.equal(run(copy, ['nope'], env).status, EXIT_ARGS, '긍정 전제: 같은 복사본이 인자 거부는 2(코드가 서로 다름)');
    assert.equal(query(), 1060);
  } finally {
    fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('h4 I16·I17·I19: 도우미 소스에 환경 변수 읽기·HKCU·자식 프로세스·셸·임시 폴더 복사 0, 릴리스 바이트에 등록 API·시험 글자', () => {
  const files = ['src/svc_main.rs', 'src/core/svc_install.rs', 'src/core/svc_setup_win.rs'];
  const src = files.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]);
  assert.ok(src[2][1].includes('CreateServiceW'), '긍정 전제: Windows 쪽이 CreateServiceW를 부름');
  for (const [f, s] of src) {
    for (const bad of ['env::var', 'var_os', 'GetEnvironmentVariable', 'ExpandEnvironmentStrings', 'HKEY_CURRENT_USER', 'Command::new', 'CreateProcess', 'ShellExecute', 'cmd.exe', 'powershell', 'temp_dir', 'CopyFile', 'fs::copy']) {
      assert.equal(s.includes(bad), false, `${f}에 ${bad} 없음`);
    }
  }
  const rel = fs.readFileSync(exe(true));
  for (const name of ['CreateServiceW', 'ChangeServiceConfig2W', 'SetServiceObjectSecurity', 'RegCreateKeyExW', 'DeleteService', 'GetFinalPathNameByHandleW']) {
    assert.ok(count(rel, name) >= 1, `긍정 전제: 릴리스 도우미가 ${name}을 가져옴`);
  }
  for (const name of ['CreateProcessW', 'ShellExecute', '--etw', '--replay', '--panic-test', 'sumun-collector-dbg', 'SUMUN_TEST_COLLECTOR_PIPE', 'SUMUN_TEST_SYSPROXY']) {
    assert.equal(count(rel, name), 0, `릴리스 도우미에 ${name} 0`);
  }
});
