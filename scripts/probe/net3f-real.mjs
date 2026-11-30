// [NET-3f] 실제 클라이언트 실측(O31, 계획 E770): 릴리스 수집기 바이트에 키 권한 판정 호출(보안 설명자 읽기·글자 바꾸기)과
// 서비스 키 경로가 있고 시험 길(시험 키 앞머리·이름 바꾸기·스스로 흉내)·권한 바꾸기가 없는지,
// 디버그 --etw(일반 권한, 메모리 기록 — HKLM 판정 없음)에 node 클라이언트가 붙으면 판 줄과 "시작 못함"(5 — 키 권한 번호가 아님)을 받고
// 두 번째 앱도 같은지, 실행 전후로 HKLM 서비스 키가 생기지 않는지 본다.
// 일반 권한. 바꾸는 것 없음. 출력에 이 PC 주소·사용자 이름·SID 없음(N40).
// 실행: node scripts/probe/net3f-real.mjs   (안에서 cargo build --bin sumun-collector, cargo build --release --bin sumun-collector)
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CARGO = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
const HELLO = '{"sumun_collector":1}';
const FAILED = '{"collector_error":"start","code":5}';
const PREFIX = String.raw`\\.\pipe\ `.trim();
const SERVICE_KEY = String.raw`HKLM\SYSTEM\CurrentControlSet\Services\sumun-collector`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const out = (k, v) => console.log(`${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const verdict = (name, ok, detail) => { results.push(ok); out(`${name} ${ok ? 'OK' : 'FAIL'}`, detail); };
const count = (buf, s) => { const n = Buffer.from(s); let c = 0; for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++; return c; };
const keyExists = () => spawnSync('reg.exe', ['query', SERVICE_KEY], { stdio: 'ignore' }).status === 0;

function build(release) {
  const r = spawnSync(CARGO, ['build', ...(release ? ['--release'] : []), '--bin', 'sumun-collector'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`빌드 실패(${release ? 'release' : 'debug'}): ${(r.stderr ?? '').split('\n').slice(-4).join(' / ')}`);
  return path.join(ROOT, 'target', release ? 'release' : 'debug', 'sumun-collector.exe');
}

async function twoLines(pipe, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await new Promise((resolve) => {
      const s = net.connect(pipe);
      const lines = [];
      let buf = '';
      s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l !== '{"hb":1}') lines.push(l); } if (lines.length >= 2) { s.destroy(); resolve(lines); } });
      s.on('error', () => resolve(null));
      setTimeout(() => { s.destroy(); resolve(lines); }, 4000);
    });
    if (got && got.length >= 2) return got;
    await sleep(200);
  }
  return null;
}

const kills = [];
try {
  const keyBefore = keyExists();
  const dbg = build(false);
  const rel = build(true);

  // ① 릴리스 바이트
  const rb = readFileSync(rel);
  const must = ['RegGetKeySecurity', 'ConvertSecurityDescriptorToStringSecurityDescriptorW', String.raw`CurrentControlSet\Services\sumun-collector`];
  const never = ['sumun-net3f-test', 'RegRenameKey', 'ImpersonateSelf', 'RegSetKeySecurity'];
  verdict('E770-1 release_acl_bytes', must.every((m) => count(rb, m) >= 1) && never.every((n) => count(rb, n) === 0),
    Object.fromEntries([...must, ...never].map((s) => [s, count(rb, s)])));

  // ② 디버그 --etw: 두 앱 모두 판 줄 + 시작 못함(5) — 키 권한 번호(0x20000004 = 536870916, 0x20000005 = 536870917)가 아님
  const pipe = `${PREFIX}sumun-net3f-real-${process.pid}`;
  const col = spawn(dbg, ['--etw', `--pipe=${pipe}`], { stdio: 'ignore' });
  let exited = null;
  col.on('exit', (c) => { exited = c; });
  kills.push(col.pid);
  const t0 = Date.now();
  const first = await twoLines(pipe, 10000);
  const firstMs = Date.now() - t0;
  await sleep(1500);
  const second = await twoLines(pipe, 10000);
  const same = (l) => !!l && l[0] === HELLO && l[1] === FAILED;
  verdict('E770-2 debug_etw_two_apps_start_failed_not_acl', same(first) && same(second) && firstMs < 5000 && exited === null,
    { first, second, first_ms: firstMs, collector_alive: exited === null });

  // ③ HKLM 서비스 키 생기지 않음
  verdict('E770-3 no_service_key_created', keyBefore === false && keyExists() === false, { before: keyBefore, after: keyExists() });
} finally {
  for (const pid of kills) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
}
out('E770 overall', results.length === 3 && results.every(Boolean) ? 'all OK' : 'FAIL');
