// [NET-3c] 실제 클라이언트 실측(O31, 계획 E759): 릴리스 수집기를 사람이 실행하는 길(탐색기 더블 클릭과 같은 cmd start, PowerShell Start-Process)로
// 띄우면 SCM 밖이라 종료 코드 4로 바로 끝나고 릴리스 파이프를 열지 않는지, 릴리스 바이트에 서비스 진입이 있고 시험 인자가 없는지,
// 디버그 재생 길(--replay)이 서비스 코드 뒤에도 node 클라이언트에게 그대로 되는지 본다.
// 일반 권한. 바꾸는 것 없음(임시 폴더 하나 — 끝에 지움). 출력에 이 PC 주소·사용자 이름·SID 없음(N40).
// 실행: node scripts/probe/net3c-real.mjs   (먼저 하는 일: cargo build --bin sumun-collector, cargo build --release --bin sumun-collector)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CARGO = path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe');
const HELLO = '{"sumun_collector":1}';
const PREFIX = String.raw`\\.\pipe\ `.trim();
const RELEASE_NAME = 'sumun-collector';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const out = (k, v) => console.log(`${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const verdict = (name, ok, detail) => { results.push(ok); out(`${name} ${ok ? 'OK' : 'FAIL'}`, detail); };
const listed = (name) => readdirSync(PREFIX).some((n) => n.toLowerCase() === name.toLowerCase());
const count = (buf, s) => { const n = Buffer.from(s); let c = 0; for (let i = buf.indexOf(n); i >= 0; i = buf.indexOf(n, i + 1)) c++; return c; };

function build(release) {
  const r = spawnSync(CARGO, ['build', ...(release ? ['--release'] : []), '--bin', 'sumun-collector'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`빌드 실패(${release ? 'release' : 'debug'}): ${(r.stderr ?? '').split('\n').slice(-4).join(' / ')}`);
  return path.join(ROOT, 'target', release ? 'release' : 'debug', 'sumun-collector.exe');
}

// 명령을 띄우고 끝날 때까지 100ms마다 릴리스 파이프를 본다(붙지 않고 목록으로)
async function launch(cmd, args, verbatim = false) {
  const t0 = Date.now();
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: verbatim });
  let stdout = '';
  p.stdout.on('data', (d) => { stdout += d; });
  let exit;
  p.on('exit', (c) => { exit = c; });
  let seen = 0;
  while (exit === undefined && Date.now() - t0 < 10000) {
    if (listed(RELEASE_NAME)) seen++;
    await sleep(100);
  }
  if (exit === undefined) spawnSync('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  return { exit, ms: Date.now() - t0, seen, stdout: stdout.trim() };
}

const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net3c-real-'));
const kills = [];
try {
  const dbg = build(false);
  const rel = build(true);
  out('premise_release_pipe_absent', !listed(RELEASE_NAME));

  // ① 사람이 실행하는 길: cmd start /wait(탐색기 더블 클릭과 같은 ShellExecute 길), PowerShell Start-Process -Wait -PassThru
  // cmd 글자는 그대로 넘긴다(node가 따옴표를 \"로 바꾸면 cmd가 못 읽음), 종료 코드는 실행 뒤에 펼침(!errorlevel! — %errorlevel%은 읽을 때 펼쳐짐)
  const viaCmd = await launch('cmd.exe', ['/d', '/v:on', '/s', '/c', `"start "" /wait "${rel}" & exit /b !errorlevel!"`], true);
  const viaPs = await launch('powershell.exe', ['-NoProfile', '-Command', `$p = Start-Process -FilePath '${rel}' -Wait -PassThru -WindowStyle Hidden; $p.ExitCode`]);
  verdict('E759-1 release_outside_scm_exit4_no_pipe',
    viaCmd.exit === 4 && viaCmd.ms < 3000 && viaCmd.seen === 0 && viaPs.stdout === '4' && viaPs.seen === 0,
    { cmd_exit: viaCmd.exit, cmd_ms: viaCmd.ms, cmd_pipe_seen: viaCmd.seen, ps_child_exit: viaPs.stdout, ps_ms: viaPs.ms, ps_pipe_seen: viaPs.seen });

  // ② 릴리스 바이트: 서비스 진입 있음, 시험 인자 없음(디버그에는 있음)
  const rb = readFileSync(rel);
  const db = readFileSync(dbg);
  verdict('E759-2 release_bytes',
    count(rb, 'StartServiceCtrlDispatcherW') >= 1 && count(rb, '--panic-test') === 0 && count(db, '--panic-test') >= 1,
    { release_dispatcher: count(rb, 'StartServiceCtrlDispatcherW'), release_panic_test: count(rb, '--panic-test'), debug_panic_test: count(db, '--panic-test') });

  // ③ 디버그 재생 길: node 클라이언트가 판 줄과 재생 줄을 받음
  const file = path.join(dir, 'events.jsonl');
  const ev = { provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: '7', ImageName: '\\Device\\HarddiskVolume9\\Test\\a.exe' } };
  writeFileSync(file, JSON.stringify(ev) + '\n');
  const pipe = `${PREFIX}sumun-net3c-real-${process.pid}`;
  const col = spawn(dbg, [`--replay=${file}`, `--pipe=${pipe}`], { stdio: 'ignore' });
  kills.push(col.pid);
  const t0 = Date.now();
  let lines = [];
  while (Date.now() - t0 < 10000 && lines.length < 2) {
    lines = await new Promise((resolve) => {
      const s = net.connect(pipe);
      const got = [];
      let buf = '';
      s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l !== '{"hb":1}') got.push(l); } if (got.length >= 2) { s.destroy(); resolve(got); } });
      s.on('error', () => resolve([]));
      setTimeout(() => { s.destroy(); resolve(got); }, 3000);
    });
    if (lines.length < 2) await sleep(200);
  }
  const replayOk = lines[0] === HELLO && (() => { try { return JSON.parse(lines[1]).data.ProcessID === '7'; } catch { return false; } })();
  verdict('E759-3 debug_replay_still_served', replayOk, { lines: lines.length, first: lines[0], ms: Date.now() - t0 });
} finally {
  for (const pid of kills) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  rmSync(dir, { recursive: true, force: true });
  await sleep(300);
  out('cleanup', { temp_left: false, release_pipe_left: listed(RELEASE_NAME) });
}
out('E759 overall', results.length === 3 && results.every(Boolean) ? 'all OK' : 'FAIL');
