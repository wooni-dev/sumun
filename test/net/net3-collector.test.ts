// [NET-3] 디버그 수집기(sumun-collector --replay --pipe) 끝에서 끝까지: node 파이프 클라이언트로 받는다.
// 사례: docs/ai/net3-cases.md M10·M13·M15·M17·M18·M19·M20, 결정 D-M1 (가). 숨은 바이트(BOM·깨진 UTF-8)는 Buffer.from 숫자로 만든다(NET-T O26).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, waitFor, sleep } from '../core/_app.mjs';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const HELLO = '{"sumun_collector":1}';
const HB = '{"hb":1}';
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

const pipeName = (tag) => `${PIPE_PREFIX}sumun-net3-c-${process.pid}-${Math.random().toString(36).slice(2, 8)}-${tag}`;
const ev = (pid, image) => ({ provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: String(pid), ImageName: `\\Device\\HarddiskVolume9\\Test\\${image}` } });
const line = (e) => JSON.stringify(e) + '\n';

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

// node 파이프 클라이언트: 받은 줄(심장 박동 뺌)을 모은다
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
const asEvents = (lines) => lines.filter((l) => l !== HELLO).map((l) => JSON.parse(l));

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'sumun-net3-c-'));
}

test('C1 재생: 첫 줄은 판 줄, BOM·깨진 줄·이벤트 아닌 줄은 빼고, 덧붙인 줄과 반쪽씩 나눠 쓴 줄은 한 번씩', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'events.jsonl');
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const broken = Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d, 0x0a]);
  writeFileSync(file, Buffer.concat([bom, Buffer.from(line(ev(1, 'a.exe'))), Buffer.from('garbage-mark-1\n'), broken,
    Buffer.from('{"provider":"x","id":1,"header_pid":4,"data":{},"extra":"garbage-mark-2"}\n'), Buffer.from(line(ev(2, 'b.exe')).replace('\n', '\r\n'))]));
  const pipe = pipeName('c1');
  const col = startCollector([`--replay=${file}`, `--pipe=${pipe}`]);
  let c;
  try {
    c = await connectWithin(pipe, 10000);
    await waitFor(async () => c.st.lines.length >= 3, 5000, '판 줄과 있던 이벤트 두 줄');
    assert.equal(c.st.lines[0], HELLO, '첫 줄은 판 줄');
    assert.deepEqual(asEvents(c.st.lines), [ev(1, 'a.exe'), ev(2, 'b.exe')], 'BOM 뒤 첫 줄·CRLF 줄은 받고, 깨진 줄·이벤트 아닌 줄은 뺌');
    assert.equal(c.st.lines.some((l) => l.includes('garbage-mark')), false, '표식이 든 줄 0');
    const third = line(ev(3, 'c.exe'));
    appendFileSync(file, third.slice(0, 20));
    await sleep(300);
    appendFileSync(file, third.slice(20));
    await waitFor(async () => asEvents(c.st.lines).length >= 3, 5000, '덧붙인 줄');
    await sleep(500);
    assert.deepEqual(asEvents(c.st.lines), [ev(1, 'a.exe'), ev(2, 'b.exe'), ev(3, 'c.exe')], '반쪽씩 나눠 쓴 줄은 정확히 한 번');
    assert.equal(col.exited(), null, '수집기는 계속 돎');
  } finally {
    c?.end();
    await col.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('C2 다시 붙은 앱은 처음 줄·앱 없던 동안의 줄을 다시 받지 않음(D-M1 (가)·M13)', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'events.jsonl');
  writeFileSync(file, line(ev(10, 'first.exe')));
  const pipe = pipeName('c2');
  const col = startCollector([`--replay=${file}`, `--pipe=${pipe}`]);
  try {
    const a = await connectWithin(pipe, 10000);
    await waitFor(async () => asEvents(a.st.lines).length === 1, 5000, '첫 클라이언트가 있던 줄');
    a.end();
    await sleep(3000);
    appendFileSync(file, line(ev(11, 'while-away.exe')));
    await sleep(1000);
    const b = await connectWithin(pipe, 5000);
    await waitFor(async () => b.st.lines[0] === HELLO, 3000, '다시 붙은 쪽 판 줄');
    appendFileSync(file, line(ev(12, 'after.exe')));
    await waitFor(async () => asEvents(b.st.lines).length >= 1, 5000, '붙은 뒤 덧붙인 줄');
    await sleep(500);
    assert.deepEqual(asEvents(b.st.lines), [ev(12, 'after.exe')], '붙은 뒤 줄만(처음 줄·없던 동안 줄 없음)');
    b.end();
  } finally {
    await col.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('C3 나쁜 인자·재생 경로는 3초 안에 종료 코드 ≠0이고 그 이름 파이프가 생기지 않음(M18·M19)', async () => {
  const exe = collectorExe();
  const dir = tempDir();
  const file = path.join(dir, 'events.jsonl');
  writeFileSync(file, line(ev(1, 'a.exe')));
  const p = pipeName('c3');
  const cases = [
    [],
    [`--replay=${file}`],
    ['--pipe='],
    [`--pipe=${path.join(dir, 'made-file')}`, `--replay=${file}`],
    [`--pipe=${String.raw`\\192.0.2.1\pipe\sumun-x`}`, `--replay=${file}`],
    [`--pipe=${PIPE_PREFIX}sumun-collector`, `--replay=${file}`],
    [`--pipe=${p}`, `--replay=${String.raw`\\192.0.2.1\share\f`}`],
    [`--pipe=${p}`, `--replay=${PIPE_PREFIX}sumun-other`],
    [`--pipe=${p}`, '--replay=CON'],
    [`--pipe=${p}`, `--replay=${dir}`],
    [`--pipe=${p}`, `--replay=${path.join(dir, 'missing.jsonl')}`],
    [`--pipe=${p}`, `--replay=${file}`, '--unknown'],
  ];
  try {
    for (const args of cases) {
      const t = Date.now();
      const r = spawnSync(exe, args, { timeout: 5000, stdio: 'ignore' });
      assert.ok(r.status !== null && r.status !== 0 && Date.now() - t < 3000, `거부: ${JSON.stringify(args)} → 종료 ${r.status} (${Date.now() - t}ms)`);
    }
    const c = await client(p);
    assert.equal(c.st.error, 'ENOENT', '그 이름 파이프 없음');
    const ex = spawnSync('cmd.exe', ['/c', 'dir', '/b', dir], { encoding: 'utf8' }).stdout;
    assert.equal(ex.includes('made-file'), false, '파일 경로를 파이프 이름으로 주어도 파일이 안 생김');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('C4 수집기는 TCP·UDP를 듣지 않고, 끝나면 붙은 클라이언트가 끝을 알고 이름이 사라짐(M15·M20)', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'events.jsonl');
  writeFileSync(file, line(ev(1, 'a.exe')));
  const pipe = pipeName('c4');
  const col = startCollector([`--replay=${file}`, `--pipe=${pipe}`]);
  try {
    const c = await connectWithin(pipe, 10000);
    await waitFor(async () => c.st.lines.length >= 2, 5000, '판 줄과 이벤트');
    const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      `@(Get-NetTCPConnection -State Listen -OwningProcess ${col.pid} -ErrorAction SilentlyContinue).Count; @(Get-NetUDPEndpoint -OwningProcess ${col.pid} -ErrorAction SilentlyContinue).Count; @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${col.pid}").Count; 'done'`],
      { encoding: 'utf8' });
    assert.deepEqual(ps.stdout.trim().split(/\r?\n/).map((s) => s.trim()), ['0', '0', '0', 'done'], `듣는 TCP·UDP·자식 프로세스 0: ${ps.stdout}`);
    const t = Date.now();
    await col.kill();
    await waitFor(async () => c.st.closed, 2000, '끝나면 클라이언트가 끊김을 앎');
    assert.ok(Date.now() - t < 3000);
    await waitFor(async () => (await client(pipe)).st.error === 'ENOENT', 2000, '끝난 뒤 이름 없음');
  } finally {
    await col.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
