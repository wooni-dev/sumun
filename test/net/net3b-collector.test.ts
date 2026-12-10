// [NET-3b] 디버그 수집기 `--etw`(실제 ETW 원천) 끝에서 끝까지 — 일반 권한에서는 세션 시작이 거부된다(net-cases F9).
// 붙은 앱은 판 줄 뒤 고정 상태 줄 {"collector_error":"start","code":5}를 받고, 수집기는 살아 있으며, 다음에 붙은 앱이 오면 다시 시도한다(D5).
// 사례 docs/ai/net3b-cases.md B21(시작 못함은 고정 문구)·B32(디버그 인자), net-cases N36. 관리자에서 돌리면 실제 세션이 열리므로 일반 권한을 먼저 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, waitFor, sleep } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const HELLO = '{"sumun_collector":1}';
const HB = '{"hb":1}';
const FAILED = '{"collector_error":"start","code":5}';
const PIPE_PREFIX = String.raw`\\.\pipe\ `.trim();

let built;
function collectorExe() {
  if (!built) {
    const env = { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` };
    const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--bin', 'sumun-collector', '--message-format=json-render-diagnostics'],
      { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let exe;
    for (const line of (r.stdout ?? '').split('\n')) {
      if (!line.startsWith('{')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.reason === 'compiler-artifact' && m.target?.name === 'sumun-collector' && m.executable) exe = m.executable;
    }
    built = { status: r.status, exe, detail: `종료 ${r.status ?? r.error?.code}: ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' / ')}` };
  }
  assert.ok(built.status === 0 && built.exe, `수집기 빌드 — ${built.detail}`);
  return built.exe;
}

const pipeName = (tag) => `${PIPE_PREFIX}sumun-net3b-c-${process.pid}-${Math.random().toString(36).slice(2, 8)}-${tag}`;

function startCollector(args) {
  const child = spawn(collectorExe(), args, { stdio: 'ignore' });
  let exit = null;
  child.on('exit', (c) => { exit = c ?? -1; });
  return {
    pid: child.pid,
    exited: () => exit,
    kill: async () => { spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); await sleep(500); },
  };
}

function client(pipe) {
  return new Promise((resolve) => {
    const s = net.connect(pipe);
    const st = { lines: [], closed: false, error: null, buf: '' };
    s.on('data', (d) => {
      st.buf += d.toString('utf8');
      let i;
      while ((i = st.buf.indexOf('\n')) >= 0) {
        const l = st.buf.slice(0, i);
        st.buf = st.buf.slice(i + 1);
        if (l !== HB) st.lines.push(l);
      }
    });
    s.on('error', (e) => { st.error = e.code ?? String(e); });
    s.on('close', () => { st.closed = true; });
    s.on('connect', () => resolve({ st, end: () => s.destroy() }));
    s.once('error', () => resolve({ st, end: () => s.destroy() }));
  });
}
async function connectWithin(pipe, ms) {
  return waitFor(async () => { const c = await client(pipe); if (c.st.error) return null; return c; }, ms, `파이프 ${pipe}에 연결`);
}

test('E1 일반 권한 --etw: 판 줄 뒤 "시작 못함" 고정 줄, 수집기는 살아 있고 다음 앱에게 다시 시도', async () => {
  const whoami = path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'whoami.exe'); // Git Bash의 whoami가 잡히지 않게
  const groups = spawnSync(whoami, ['/groups'], { encoding: 'utf8' }).stdout ?? '';
  assert.ok(groups.includes('S-1-16-8192') && !groups.includes('S-1-16-12288'), '전제: 일반 권한(Medium)에서 실행 — 관리자면 실제 세션이 열림');
  const pipe = pipeName('e1');
  const col = startCollector(['--etw', `--pipe=${pipe}`]);
  try {
    const a = await connectWithin(pipe, 10000);
    await waitFor(async () => a.st.lines.length >= 2, 5000, '판 줄과 상태 줄');
    assert.deepEqual(a.st.lines.slice(0, 2), [HELLO, FAILED], `받은 줄: ${JSON.stringify(a.st.lines)}`);
    await sleep(1000);
    assert.equal(col.exited(), null, '수집기는 살아 있음(시작 실패로 끝나지 않음)');
    assert.equal(a.st.lines.filter((l) => l === FAILED).length, 1, '상태 줄은 한 번');
    a.end();
    await sleep(1500);
    const b = await connectWithin(pipe, 10000);
    await waitFor(async () => b.st.lines.length >= 2, 5000, '다음 앱의 판 줄과 상태 줄');
    assert.deepEqual(b.st.lines.slice(0, 2), [HELLO, FAILED], '다음에 붙은 앱이 오면 다시 시도(D5)');
    assert.equal(col.exited(), null);
    b.end();
  } finally {
    await col.kill();
  }
});
