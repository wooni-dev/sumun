// [NET-3c] 수집기 실행 파일 끝에서 끝까지(사례 docs/ai/net3c-cases.md C1·C20·C21·C23·C24, net3b-cases B28·B30·B32).
// 릴리스는 서비스로만 돈다: SCM 밖에서 실행하면 정한 종료 코드 4(인자 거부 2와 다름)로 바로 끝나고 파이프를 열지 않는다.
// 디버그 시험 원천 --panic-test는 패닉하면 프로세스 전체가 끝나는지(반쯤 살아 있지 않음 — D-C8) 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, waitFor, sleep } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const PIPE_PREFIX = String.raw`\\.\pipe\ `.trim();
const RELEASE_PIPE = `${PIPE_PREFIX}sumun-collector`;
const EXIT_NOT_SCM = 4;

const builds = {};
function exe(release) {
  const key = release ? 'release' : 'debug';
  if (!builds[key]) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', ...(release ? ['--release'] : []), '--bin', 'sumun-collector', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let file;
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun-collector' && m.executable) file = m.executable;
    }
    builds[key] = { status: r.status, file, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  const b = builds[key];
  assert.ok(b.status === 0 && b.file, `수집기 빌드(${key}) — ${b.detail}`);
  return b.file;
}

function count(buf, s) {
  const n = Buffer.from(s, 'latin1');
  let c = 0;
  for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++;
  return c;
}

// 파이프에 붙어 본다: 'open' | 오류 코드
function probe(pipe) {
  return new Promise((resolve) => {
    const s = net.connect(pipe);
    s.once('connect', () => { s.destroy(); resolve('open'); });
    s.once('error', (e) => resolve(e.code ?? String(e)));
  });
}

// 파이프 목록에 그 이름이 있나(붙지 않고 본다 — 붙으면 원천이 시작됨)
function listed(pipe) {
  const name = pipe.slice(PIPE_PREFIX.length).toLowerCase();
  return fs.readdirSync(PIPE_PREFIX).some((n) => n.toLowerCase() === name);
}

// 실행하고 끝날 때까지 100ms마다 릴리스 파이프를 본다
async function runWatching(file, args, env) {
  const child = spawn(file, args, { stdio: 'ignore', env: env ?? process.env });
  const t0 = Date.now();
  let exit;
  child.on('exit', (c) => { exit = c ?? -1; });
  let seen = 0;
  while (exit === undefined && Date.now() - t0 < 3000) {
    if (listed(RELEASE_PIPE)) seen++;
    await sleep(100);
  }
  const ms = Date.now() - t0;
  if (exit === undefined) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  return { exit, ms, seen };
}

test('C1·C23 릴리스를 SCM 밖에서 실행하면 3초 안에 종료 코드 4, 파이프 0 — 환경 변수를 바꿔도 같음', async () => {
  const rel = exe(true);
  const bytes = fs.readFileSync(rel);
  assert.ok(count(bytes, 'StartServiceCtrlDispatcherW') >= 1, '긍정 전제: 릴리스에 서비스 진입이 있음');
  assert.ok(fs.readdirSync(PIPE_PREFIX).length > 0, '긍정 전제: 파이프 목록을 읽음');
  assert.equal(listed(RELEASE_PIPE), false, '전제: 릴리스 파이프가 미리 없음(설치된 서비스 없음)');
  const variants = [
    ['기본', {}],
    ['RUST_MIN_STACK=1', { RUST_MIN_STACK: '1' }],
    ['RUST_MIN_STACK 큼', { RUST_MIN_STACK: '99999999999' }],
    ['RUST_BACKTRACE=full', { RUST_BACKTRACE: 'full' }],
    ['SUMUN_DEBUG', { SUMUN_DEBUG: '1' }],
    ['계정 이름 흉내', { USERNAME: 'LOCAL SERVICE', USERDOMAIN: 'NT AUTHORITY' }],
  ];
  for (const [tag, extra] of variants) {
    const r = await runWatching(rel, [], { ...process.env, ...extra });
    assert.equal(r.exit, EXIT_NOT_SCM, `${tag}: 종료 코드 4(SCM 아님) — 받은 값 ${r.exit}, ${r.ms}ms`);
    assert.ok(r.ms < 3000, `${tag}: 3초 안 — ${r.ms}ms`);
    assert.equal(r.seen, 0, `${tag}: 릴리스 파이프 0번`);
  }
});

test('C20·C24 릴리스 바이트: 시험 인자·자식·바깥 연결·계정 이름 찾기·레지스트리 쓰기 글자 0, 시험 인자를 주면 거부', async () => {
  const rel = fs.readFileSync(exe(true));
  const dbg = fs.readFileSync(exe(false));
  assert.ok(count(dbg, '--panic-test') >= 1, '긍정 전제: 디버그에는 시험 인자');
  assert.equal(count(rel, '--panic-test'), 0, '릴리스에 시험 인자 글자 0');
  assert.ok(count(rel, 'ImpersonateNamedPipeClient') >= 1, '긍정 전제: 글자 세기가 가져온 API를 셈');
  // 레지스트리 쓰기(RegSetValueExW)는 기록 장소가 레지스트리라 있다(C24 "D-C4가 레지스트리일 때만" — D-C4 (나)). 그 범위는 net3e-collector.test.ts가 본다
  // LookupAccountNameW는 있다(C24 기대 바꿈 — D-U6 (가): 세션 사용자 `도메인\이름` → SID, ETW 콜백 밖 조회 스레드에서만. NET-3h)
  for (const name of ['CreateProcessW', 'CreateProcessA', 'ShellExecute', 'WSAStartup', 'getaddrinfo', 'WinHttpOpen', 'InternetOpenW', 'LookupAccountSidW']) {
    assert.equal(count(rel, name), 0, `릴리스에 ${name} 0`);
  }
  const r = await runWatching(exe(true), ['--panic-test'], process.env);
  assert.ok(r.exit !== undefined && r.exit !== 0 && r.exit !== EXIT_NOT_SCM, `릴리스 --panic-test는 인자 거부(받은 값 ${r.exit})`);
  assert.equal(r.seen, 0);
});

test('C21 디버그 시험 원천이 패닉하면 5초 안에 프로세스 끝(≠0), 파이프 이름 없어지고 붙은 앱은 EOF', async () => {
  const pipe = `${PIPE_PREFIX}sumun-net3c-c-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const child = spawn(exe(false), ['--panic-test', `--pipe=${pipe}`], { stdio: 'ignore' });
  let exit;
  child.on('exit', (c) => { exit = c ?? -1; });
  try {
    await waitFor(async () => listed(pipe) || null, 10000, '전제: 파이프가 열림(원천은 앱이 붙을 때 시작 — 목록으로만 봄)');
    await sleep(300);
    assert.equal(exit, undefined, '전제: 앱이 붙기 전에는 살아 있음');
    const st = { closed: false, connected: false };
    const s = net.connect(pipe);
    s.on('connect', () => { st.connected = true; });
    s.on('data', () => {});
    s.on('error', () => {});
    s.on('close', () => { st.closed = true; });
    const t0 = Date.now();
    await waitFor(async () => exit !== undefined || null, 5000, '패닉 뒤 프로세스 끝');
    assert.ok(Date.now() - t0 < 5000);
    assert.notEqual(exit, 0, `종료 코드 ≠0 — ${exit}`);
    await waitFor(async () => st.closed || null, 2000, '붙은 앱 EOF');
    assert.equal(listed(pipe), false, '파이프 이름 없어짐');
    assert.equal(await probe(pipe), 'ENOENT', '붙어 봐도 없음');
  } finally {
    if (exit === undefined) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
});
