// [NET-4d] 실측: p1·p6 첫 실행 실패 진단.
// ① p1(B5): 디버그 앱을 띄우고 msedgewebview2.exe 프로세스마다 부모 PID와 그 부모 이름, 앱(sumun.exe)의 직계 자식을 적는다.
// ② p6(B24): 디버그 재생 수집기에 시험 클라이언트 4개(Node net.connect 또는 .NET 식별 수준)를 붙인 뒤 앱을 띄워 collector_state를 15초 적는다.
// 실행: node scripts/probe/net4d-proc.mjs [webview|fill-node|fill-dotnet]
// 커밋된 도우미(test/core/_app.mjs)만 쓴다
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, freePort, waitFor, sleep, connectResult } from '../../test/core/_app.mjs';

const mode = process.argv[2] ?? 'webview';
const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
const r = spawnSync(path.join(CARGO_BIN, 'cargo.exe'), ['build', '--message-format=json-render-diagnostics'], {
  cwd: ROOT, env: { ...process.env, PATH: `${CARGO_BIN}${path.delimiter}${process.env.PATH ?? ''}` }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
});
const exe = {};
for (const line of (r.stdout ?? '').split('\n')) {
  if (!line.startsWith('{')) continue;
  try { const m = JSON.parse(line); if (m.reason === 'compiler-artifact' && m.target?.kind?.includes('bin') && m.executable) exe[m.target.name] = m.executable; } catch {}
}
if (r.status !== 0 || !exe.sumun || !exe['sumun-collector']) throw new Error(`빌드 실패: ${r.status}`);

const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const events = [
  { provider: 'Microsoft-Windows-Kernel-Process', id: 1, header_pid: 4, data: { ProcessID: '9200', ImageName: '\\Device\\HarddiskVolume9\\Test\\fill.exe' } },
  { provider: 'Microsoft-Windows-Kernel-Network', id: 12, header_pid: 4, data: { PID: '9200', size: '0', daddr: ip4('192.0.2.70'), saddr: ip4('192.0.2.200'), dport: be16(80), sport: be16(50200) } },
];
const name = `\\\\.\\pipe\\sumun-net4d-probe2-${process.pid}`;
const short = name.replace(/^\\\\\.\\pipe\\/, '');

const kill = (pid) => spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
const cleanup = [];
try {
  let col;
  const clients = [];
  if (mode !== 'webview') {
    const rdir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-probe2-'));
    const file = path.join(rdir, 'events.jsonl');
    writeFileSync(file, events.map((e) => JSON.stringify(e) + '\n').join(''), 'utf8');
    col = spawn(exe['sumun-collector'], [`--replay=${file}`, `--pipe=${name}`], { stdio: 'ignore' });
    cleanup.push(async () => { kill(col.pid); await sleep(1000); rmSync(rdir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); });
    await sleep(1500);
    for (let i = 0; i < 4; i++) {
      if (mode === 'fill-node') {
        const c = await new Promise((ok) => {
          const k = net.connect(name);
          let buf = '';
          k.on('data', (b) => { buf += b; if (buf.includes('"sumun_collector"')) ok(k); });
          k.on('error', (e) => ok(`오류 ${e.code}`));
          setTimeout(() => ok('시간 초과'), 3000);
        });
        console.log(`Node 클라이언트 ${i + 1}: ${typeof c === 'string' ? c : '판 줄 받음'}`);
        if (typeof c !== 'string') { c.on('error', () => {}); clients.push(c); }
      } else {
        const ps = spawn('powershell.exe', ['-NoProfile', '-Command',
          `$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', '${short}', [System.IO.Pipes.PipeDirection]::In, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification); $c.Connect(3000); $b = New-Object byte[] 64; $n = $c.Read($b, 0, 64); [Console]::Out.WriteLine('read ' + $n + ' ' + [Text.Encoding]::ASCII.GetString($b, 0, $n).Trim()); Start-Sleep -Seconds 60`], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        ps.stdout.on('data', (b) => { out += b; });
        ps.stderr.on('data', (b) => { out += b; });
        await waitFor(async () => out.includes('read') || out.includes('Exception'), 15000, `.NET 클라이언트 ${i + 1}`);
        console.log(`.NET 클라이언트 ${i + 1}: ${out.trim().split('\n')[0]}`);
        clients.push({ destroy: () => kill(ps.pid) });
      }
    }
  }
  const port = await freePort();
  const D = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-net4d-probe2-app-'));
  const sp = path.join(dir, 'sysproxy.json');
  writeFileSync(sp, JSON.stringify({ ProxyEnable: 0, ProxyServer: '', AutoConfigURL: '', flags: 9 }), 'utf8');
  const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, LOCALAPPDATA: dir, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv'), SUMUN_TEST_SYSPROXY: sp };
  if (mode !== 'webview') env.SUMUN_TEST_COLLECTOR_PIPE = name;
  const app = spawn(exe.sumun, [`--port=${port}`], { env, stdio: 'ignore' });
  cleanup.unshift(async () => {
    for (const c of clients) c.destroy();
    kill(app.pid);
    await waitFor(async () => (await connectResult('127.0.0.1', port)) !== 'connected', 30000, '프록시 포트 닫힘');
    await sleep(1500);
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  });
  const t = await waitFor(async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).find((p) => p.type === 'page' && p.url.startsWith('http://tauri.localhost/') && !p.url.includes('/widget.html')); } catch { return null; } }, 30000, 'main 창');
  if (mode === 'webview') {
    await sleep(3000);
    const q = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name; $by = @{}; $all | ForEach-Object { $by[$_.ProcessId] = $_ }; ` +
      `'앱 PID ${app.pid} 직계 자식: ' + ((($all | Where-Object { $_.ParentProcessId -eq ${app.pid} }) | ForEach-Object { $_.Name + '(' + $_.ProcessId + ')' }) -join ', '); ` +
      `$all | Where-Object { $_.Name -eq 'msedgewebview2.exe' } | ForEach-Object { $p = $by[$_.ParentProcessId]; 'webview ' + $_.ProcessId + ' 부모 ' + $_.ParentProcessId + ' ' + $(if ($p) { $p.Name } else { '(없음)' }) }`], { encoding: 'utf8' });
    console.log((q.stdout ?? '').trim());
  } else {
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    let seq = 0;
    const pend = new Map();
    ws.onmessage = (m) => { const j = JSON.parse(m.data); pend.get(j.id)?.(j); pend.delete(j.id); };
    const ev = (expression) => new Promise((ok) => { const id = ++seq; pend.set(id, (j) => ok(j.result?.result?.value)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
    await waitFor(async () => (await ev('typeof window.__TAURI_INTERNALS__?.invoke')) === 'function', 10000, 'invoke');
    const t0 = Date.now();
    let last = '';
    while (Date.now() - t0 < 15000) {
      const v = String(await ev("window.__TAURI_INTERNALS__.invoke('collector_state')"));
      if (v !== last) { console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${v}`); last = v; }
      await sleep(100);
    }
    ws.close();
  }
} finally {
  for (const f of cleanup) await f();
}
