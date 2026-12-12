// [NET-5b] 실제 클라이언트 실측(O31, 계획 E838): 릴리스 수집기 바이트에 SCM 질의 API는 있고 서비스 바꾸기·제어 API는 없는지,
// 디버그 --etw(일반 권한, 메모리 기록 — 서비스로 돌지 않으므로 SCM 확인 안 함)에 node 클라이언트가 붙으면 판 줄과
// "시작 못함" 5(일반 권한 ETW 거부 — 서비스 SD 번호 0x20000006·0x20000007이 아님)를 5초 안에 받는지,
// 실행 전후로 sumun-collector 서비스가 없는지(1060) 본다.
// 일반 권한. 바꾸는 것 없음. 출력에 이 PC 주소·사용자 이름·SID 없음(N40).
// 실행: node scripts/probe/net5b-real.mjs   (안에서 cargo build --bin sumun-collector, cargo build --release --bin sumun-collector)
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CARGO = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
const SC = String.raw`C:\Windows\System32\sc.exe`;
const HELLO = '{"sumun_collector":1}';
const FAILED = '{"collector_error":"start","code":5}';
const PREFIX = String.raw`\\.\pipe\ `.trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const out = (k, v) => console.log(`${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const verdict = (name, ok, detail) => { results.push(ok); out(`${name} ${ok ? 'OK' : 'FAIL'}`, detail); };
const count = (buf, s) => { const n = Buffer.from(s); let c = 0; for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++; return c; };
const scQuery = () => spawnSync(SC, ['query', 'sumun-collector'], { stdio: 'ignore' }).status;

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
  const before = scQuery();
  const dbg = build(false);
  const rel = build(true);

  // ① 릴리스 바이트
  const rb = readFileSync(rel);
  const must = ['QueryServiceObjectSecurity', 'OpenServiceW', 'OpenSCManagerW'];
  const never = ['ChangeServiceConfigW', 'SetServiceObjectSecurity', 'ControlService', 'StartServiceW', 'DeleteService'];
  verdict('E838-1 release_scm_bytes', must.every((m) => count(rb, m) >= 1) && never.every((n) => count(rb, n) === 0),
    Object.fromEntries([...must, ...never].map((s) => [s, count(rb, s)])));

  // ② 디버그 --etw: 판 줄 + 시작 못함 5(서비스 SD 번호 아님)
  const pipe = `${PREFIX}sumun-net5b-real-${process.pid}`;
  const col = spawn(dbg, ['--etw', `--pipe=${pipe}`], { stdio: 'ignore' });
  let exited = null;
  col.on('exit', (c) => { exited = c; });
  kills.push(col.pid);
  const t0 = Date.now();
  const first = await twoLines(pipe, 10000);
  const ms = Date.now() - t0;
  verdict('E838-2 debug_etw_start_failed_not_svc_sd', !!first && first[0] === HELLO && first[1] === FAILED && ms < 5000 && exited === null,
    { first, ms, collector_alive: exited === null });

  // ③ 서비스 없음(1060) 전후
  const after = scQuery();
  verdict('E838-3 no_service_before_after', before === 1060 && after === 1060, { before, after });
} finally {
  for (const pid of kills) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
}
out('E838 overall', results.length === 3 && results.every(Boolean) ? 'all OK' : 'FAIL');
