// [NET-3e] 실제 클라이언트 실측(O31, 계획 E763): 릴리스 수집기 바이트에 서비스 Parameters 값 읽기·쓰기만 있는지,
// 디버그 --etw(일반 권한 — 세션 시작이 거부됨)에 node 클라이언트가 붙으면 판 줄과 "시작 못함"(5)을 받고 두 번째 앱도 같은지(기록은 메모리 —
// 만들지 못한 이름은 남지 않음), 실행 전후로 HKLM 서비스 키가 생기지 않는지 본다.
// 일반 권한. 바꾸는 것 없음. 출력에 이 PC 주소·사용자 이름·SID 없음(N40).
// 실행: node scripts/probe/net3e-real.mjs   (먼저 하는 일: cargo build --bin sumun-collector, cargo build --release --bin sumun-collector)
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
  const must = ['RegOpenKeyExW', 'RegSetValueExW', String.raw`CurrentControlSet\Services\sumun-collector\Parameters`, 'LastSessions'];
  const never = ['RegFlushKey', 'RegCreateKeyExW', 'RegSetKeySecurity', 'RegGetValueW', 'sumun-net3e-test'];
  verdict('E763-1 release_registry_bytes', must.every((m) => count(rb, m) >= 1) && never.every((n) => count(rb, n) === 0),
    Object.fromEntries([...must, ...never].map((s) => [s, count(rb, s)])));

  // ② 디버그 --etw: 두 앱 모두 판 줄 + 시작 못함(5)
  const pipe = `${PREFIX}sumun-net3e-real-${process.pid}`;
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
  verdict('E763-2 debug_etw_two_apps_start_failed', same(first) && same(second) && firstMs < 5000 && exited === null,
    { first, second, first_ms: firstMs, collector_alive: exited === null });

  // ③ HKLM 서비스 키 생기지 않음
  verdict('E763-3 no_service_key_created', keyBefore === false && keyExists() === false, { before: keyBefore, after: keyExists() });
} finally {
  for (const pid of kills) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
}
out('E763 overall', results.length === 3 && results.every(Boolean) ? 'all OK' : 'FAIL');
