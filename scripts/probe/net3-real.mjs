// [NET-3] 실제 클라이언트 실측(O31, 계획 E746·E747): 디버그 수집기(--replay)를 node·PowerShell 클라이언트로 받고,
// SMB 경로 거부·듣는 포트 0·릴리스 수집기의 디버그 인자 거부·연결 폭주 뒤 핸들·스레드·거대 줄 메모리를 잰다.
// 일반 권한. 바꾸는 것 없음(임시 폴더는 끝에 지움). 출력에 이 PC 주소·사용자 이름 없음(N40 — 경로는 <TEMP>로 가림).
// 실행: node scripts/probe/net3-real.mjs   (먼저 하는 일: cargo build --bin sumun-collector, cargo build --release --bin sumun-collector)
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CARGO = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
const HELLO = '{"sumun_collector":1}';
const PREFIX = String.raw`\\.\pipe\ `.trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const out = (k, v) => { const s = `${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`.replaceAll(os.tmpdir(), '<TEMP>'); console.log(s); };
const verdict = (name, ok, detail) => { results.push(ok); out(`${name} ${ok ? 'OK' : 'FAIL'}`, detail); };
const ps = (cmd) => spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).stdout.trim();
const ev = (pid, image) => ({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: String(pid), ImageName: `\\Device\\HarddiskVolume9\\Test\\${image}` } });
const line = (e) => JSON.stringify(e) + '\n';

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

const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net3-real-'));
const kills = [];
try {
  const dbg = build(false);
  const rel = build(true);
  const file = path.join(dir, 'events.jsonl');
  writeFileSync(file, line(ev(1, 'a.exe')) + line(ev(2, 'b.exe')));
  const pipe = `${PREFIX}sumun-net3-real-${process.pid}`;
  const short = pipe.slice(PREFIX.length);
  const col = spawn(dbg, [`--replay=${file}`, `--pipe=${pipe}`], { stdio: 'ignore' });
  kills.push(col.pid);

  // ① node·PowerShell 클라이언트
  const c = await until(async () => { const x = await nodeClient(pipe); return x.st.error ? null : x; }, 10000);
  await until(async () => c.st.lines.length >= 3, 5000);
  appendFileSync(file, line(ev(3, 'c.exe')));
  await until(async () => c.st.lines.length >= 4, 5000);
  const nodeOk = c?.st.lines[0] === HELLO && c.st.lines.slice(1, 4).map((l) => JSON.parse(l).data.ProcessID).join(',') === '1,2,3';
  const psRead = ps(`$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', '${short}', [System.IO.Pipes.PipeDirection]::In); $c.Connect(5000); $r = New-Object System.IO.StreamReader($c); $r.ReadLine(); $c.Dispose()`);
  verdict('E746-1 node·PowerShell 클라이언트', nodeOk && psRead === HELLO, { node: c?.st.lines.length, nodeFirst: c?.st.lines[0], powershellFirst: psRead });

  // ② SMB 경로(전제: 거부 플래그 없는 PowerShell 5.1 서버는 SMB로 열림)
  const smb = ps(`
    $prem = 'sumun-net3-real-plain-' + [guid]::NewGuid().ToString('N').Substring(0,6)
    $s = New-Object System.IO.Pipes.NamedPipeServerStream($prem, 'Out', 1, 'Byte', 'Asynchronous')
    $null = $s.BeginWaitForConnection($null, $null)
    $p = New-Object System.IO.Pipes.NamedPipeClientStream('127.0.0.1', $prem, [System.IO.Pipes.PipeDirection]::In)
    try { $p.Connect(3000); 'premise=open' } catch { 'premise=' + $_.Exception.GetType().Name }
    $p.Dispose(); $s.Dispose()
    foreach ($h in '127.0.0.1','localhost') {
      $x = New-Object System.IO.Pipes.NamedPipeClientStream($h, '${short}', [System.IO.Pipes.PipeDirection]::In)
      try { $x.Connect(3000); "$h=open" } catch { "$h=" + $_.Exception.GetType().Name }
      $x.Dispose()
    }`).split(/\r?\n/).map((s) => s.trim());
  verdict('E746-2 SMB 경로 거부', smb[0] === 'premise=open' && smb.slice(1).every((s) => !s.endsWith('=open')), smb);

  // ③ 듣는 끝점 0
  const listen = ps(`@(Get-NetTCPConnection -State Listen -OwningProcess ${col.pid} -ErrorAction SilentlyContinue).Count; @(Get-NetUDPEndpoint -OwningProcess ${col.pid} -ErrorAction SilentlyContinue).Count`).split(/\r?\n/).map((s) => s.trim());
  verdict('E746-3 TCP Listen·UDP 끝점 0', listen.join(',') === '0,0', listen);

  // ④ 릴리스 수집기: 디버그 인자 거부, 그 이름 파이프 없음, 실행 파일에 인자 글자 없음
  const rpipe = `${PREFIX}sumun-rel-test-${process.pid}`;
  const forms = [[`--pipe=${rpipe}`, `--replay=${file}`], ['--replay', file, '--pipe', rpipe], [`--PIPE=${rpipe}`], []];
  const rel4 = forms.map((args) => { const t = Date.now(); const r = spawnSync(rel, args, { timeout: 5000, stdio: 'ignore' }); return { args: args.length, status: r.status, ms: Date.now() - t }; });
  const relPipe = (await nodeClient(rpipe)).st.error;
  const bytes = (p) => readFileSync(p).includes(Buffer.from('--replay'));
  verdict('E746-4 릴리스 디버그 인자 거부', rel4.every((r) => r.status !== null && r.status !== 0 && r.ms < 5000) && relPipe === 'ENOENT' && !bytes(rel) && bytes(dbg),
    { rel4, relPipe, relHasReplayText: bytes(rel), debugHasReplayText: bytes(dbg) });

  // ⑤ 연결·끊기 200회(231이면 잠깐 뒤 다시) 뒤 핸들·스레드
  c.end();
  await sleep(2000);
  const counts = () => ps(`$p = Get-Process -Id ${col.pid}; "$($p.HandleCount),$($p.Threads.Count)"`).split(',').map(Number);
  const base = counts();
  const t0 = Date.now();
  let busy = 0;
  for (let i = 0; i < 200; i++) {
    for (;;) { const x = await nodeClient(pipe); if (!x.st.error) { if (i % 3 === 0) await until(async () => x.st.lines.length > 0, 2000); x.end(); break; } busy++; await sleep(10); }
  }
  const churnMs = Date.now() - t0;
  await sleep(5000);
  const after = counts();
  verdict('E746-5 연결 200회 뒤 핸들·스레드 기준선 +20 이하', after[0] - base[0] <= 20 && after[1] - base[1] <= 20, { base, after });
  out('E747 [탐색] 연결 200회 시간(ms)·다시 시도 수', { churnMs, busyRetries: busy });

  // E747 [탐색]: 64MiB 거대 줄(줄바꿈 없음) 재생 중 작업 집합 최대 증가
  const keep = await nodeClient(pipe);
  await sleep(500);
  const ws = () => Number(ps(`(Get-Process -Id ${col.pid}).WorkingSet64`));
  const ws0 = ws();
  const fd = openSync(file, 'a');
  const mb = Buffer.alloc(1024 * 1024, 0x61);
  let peak = ws0;
  for (let i = 0; i < 64; i++) { writeSync(fd, mb); if (i % 8 === 7) { peak = Math.max(peak, ws()); } }
  writeSync(fd, '\n' + line(ev(4, 'after-giant.exe')));
  closeSync(fd);
  const gotAfter = await until(async () => keep.st.lines.some((l) => l.includes('after-giant')), 15000);
  peak = Math.max(peak, ws());
  out('E747 [탐색] 64MiB 줄 동안 작업 집합 최대 증가(MiB)·뒤 정상 줄 받음', { growMiB: Math.round((peak - ws0) / 1048576 * 10) / 10, gotAfter: !!gotAfter, gotGiant: keep.st.lines.some((l) => l.length > 70000) });
  keep.end();
} finally {
  for (const pid of kills) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  out('cleanup', { dirLeft: existsSync(dir) });
}
console.log(results.length === 5 && results.every(Boolean) ? '결과: 모두 OK' : `결과: OK ${results.filter(Boolean).length}/${results.length}`);
