// [NET-3b] 실제 클라이언트 실측(O31, 계획 E751): 디버그 수집기 --etw(일반 권한 — ETW 세션 시작이 거부됨)를 node·PowerShell(식별 수준) 클라이언트로 받고,
// 릴리스 실행 파일에 --etw 글자가 없는지·릴리스가 --etw를 거부하는지·수집기가 듣는 포트가 없는지 본다.
// 일반 권한. 바꾸는 것 없음. 출력에 이 PC 주소·사용자 이름·SID 없음(N40).
// 실행: node scripts/probe/net3b-real.mjs   (먼저 하는 일: cargo build --bin sumun-collector, cargo build --release --bin sumun-collector)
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const out = (k, v) => console.log(`${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const verdict = (name, ok, detail) => { results.push(ok); out(`${name} ${ok ? 'OK' : 'FAIL'}`, detail); };
const ps = (cmd) => (spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).stdout ?? '').trim();

function build(release) {
  const r = spawnSync(CARGO, ['build', ...(release ? ['--release'] : []), '--bin', 'sumun-collector'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`빌드 실패(${release ? 'release' : 'debug'}): ${(r.stderr ?? '').split('\n').slice(-4).join(' / ')}`);
  return path.join(ROOT, 'target', release ? 'release' : 'debug', 'sumun-collector.exe');
}
function nodeClient(pipe) {
  return new Promise((resolve) => {
    const s = net.connect(pipe);
    const st = { lines: [], buf: '', closed: false, error: null };
    s.on('data', (d) => { st.buf += d; let i; while ((i = st.buf.indexOf('\n')) >= 0) { const l = st.buf.slice(0, i); st.buf = st.buf.slice(i + 1); if (l !== '{"hb":1}') st.lines.push(l); } });
    s.on('error', (e) => { st.error = e.code; resolve({ st, end: () => s.destroy() }); });
    s.on('close', () => { st.closed = true; });
    s.on('connect', () => resolve({ st, end: () => s.destroy() }));
  });
}
async function until(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; }
const count = (buf, s) => { const n = Buffer.from(s); let c = 0; for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++; return c; };

const kills = [];
try {
  const groups = spawnSync(path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'whoami.exe'), ['/groups'], { encoding: 'utf8' }).stdout ?? '';
  out('premise_medium_integrity', groups.includes('S-1-16-8192') && !groups.includes('S-1-16-12288'));
  const dbg = build(false);
  const rel = build(true);
  const pipe = `${PREFIX}sumun-net3b-real-${process.pid}`;
  const short = pipe.slice(PREFIX.length);
  const col = spawn(dbg, ['--etw', `--pipe=${pipe}`], { stdio: 'ignore' });
  let exited = null;
  col.on('exit', (c) => { exited = c; });
  kills.push(col.pid);

  // ① node(SQOS 없음 — 신원 모름) · PowerShell(식별 수준) 클라이언트: 판 줄과 시작 못함 고정 줄
  const t0 = Date.now();
  const c = await until(async () => { const x = await nodeClient(pipe); return x.st.error ? null : x; }, 10000);
  await until(async () => c && c.st.lines.length >= 2, 5000);
  const nodeLines = c ? c.st.lines.slice(0, 2) : [];
  const nodeMs = Date.now() - t0;
  c?.end();
  await sleep(1500);
  const psOut = ps(`$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', '${short}', [System.IO.Pipes.PipeDirection]::In, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification); $c.Connect(5000); $r = New-Object System.IO.StreamReader($c); $r.ReadLine(); $r.ReadLine(); $c.Dispose()`).split(/\r?\n/);
  await sleep(500);
  verdict('E751-1 node_and_powershell_get_hello_then_start_failed',
    JSON.stringify(nodeLines) === JSON.stringify([HELLO, FAILED]) && nodeMs < 15000 && JSON.stringify(psOut) === JSON.stringify([HELLO, FAILED]) && exited === null,
    { node: nodeLines, node_ms: nodeMs, powershell: psOut, collector_alive: exited === null });

  // ③ 듣는 TCP·UDP 0(수집기가 살아 있는 동안)
  const listen = ps(`@(Get-NetTCPConnection -State Listen -OwningProcess ${col.pid} -ErrorAction SilentlyContinue).Count; @(Get-NetUDPEndpoint -OwningProcess ${col.pid} -ErrorAction SilentlyContinue).Count`).split(/\r?\n/).map((s) => s.trim());
  verdict('E751-3 collector_listens_nothing', JSON.stringify(listen) === '["0","0"]', { tcp_listen: listen[0], udp: listen[1] });
  spawnSync('taskkill.exe', ['/PID', String(col.pid), '/T', '/F'], { stdio: 'ignore' });

  // ② 릴리스: 실행 파일 바이트에 --etw 0(디버그에는 있음 — 긍정 전제), --etw를 주면 5초 안에 종료 ≠0·그 이름 파이프 0
  const relBytes = readFileSync(rel);
  const dbgBytes = readFileSync(dbg);
  const relPipe = `${PREFIX}sumun-net3b-rel-${process.pid}`;
  const t = Date.now();
  const r = spawnSync(rel, ['--etw', `--pipe=${relPipe}`], { timeout: 5000, stdio: 'ignore' });
  const relMs = Date.now() - t;
  const relPipeSeen = await nodeClient(relPipe);
  const bare = spawnSync(rel, [], { timeout: 5000, stdio: 'ignore' });
  verdict('E751-2 release_has_no_etw_flag_and_rejects_it',
    count(relBytes, '--etw') === 0 && count(dbgBytes, '--etw') > 0 && r.status !== null && r.status !== 0 && relMs < 5000 && relPipeSeen.st.error === 'ENOENT',
    { release_etw_bytes: count(relBytes, '--etw'), debug_etw_bytes: count(dbgBytes, '--etw'), release_exit: r.status, release_ms: relMs, pipe: relPipeSeen.st.error ?? 'opened', release_no_args_exit: bare.status });
} finally {
  for (const pid of kills) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
}
out('E751 overall', results.length === 3 && results.every(Boolean) ? 'all OK' : 'FAIL');
