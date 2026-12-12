// [REPORT-NET] 보고서 실행 증거(O52): NET-T 흐름의 경로마다 실제 클라이언트로 한 번씩 본다.
// 실행: node scripts/probe/net-report/real.mjs
// 경로 1 — 평문 HTTP(curl.exe POST·CONNECT) + 디버그 수집기 기록 재생의 연결 줄(남의 DNS 이름·루프백) + 위젯 멈춤·재개
// 경로 2 — 가짜 수집기: 별도 PowerShell 프로세스가 수집기 파이프 이름을 먼저 쥠 → 상태·가짜 줄 0 → 놓은 뒤 진짜(재생)에 붙음
// 경로 3 — 수집기 없음: consent.exe(UAC 창) 0·"수집기 없음"·curl.exe 중계 → 수집기가 뜨면 붙음
// 경로 4 — 일반 권한 실제 ETW: 디버그 수집기 --etw + curl.exe --noproxy * http://example.com(일반 권한이면 세션을 못 엶 — 상태 글자 기록)
// 시험 재생 주소는 192.0.2.x만. 만드는 것은 임시 폴더뿐이고 끝에 지운다. 바깥 연결은 경로 4의 example.com 하나.
import { spawn, spawnSync } from 'node:child_process';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG, dest } from '../../../test/net/_net4d.mjs';
import { waitFor, sleep } from '../../../test/core/_app.mjs';

const t0 = Date.now();
const log = (s) => console.log(`[${String(Date.now() - t0).padStart(6)}ms] ${s}`);
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000 + (pid % 1000)) } });
const conn = (pid, addr, port, sent, recv) => [tcp(12, pid, addr, port, 0), tcp(10, pid, addr, port, sent), tcp(11, pid, addr, port, recv)];
const dns = (pid, name, results) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: results } });
const consent = () => /consent\.exe/i.test(spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq consent.exe', '/NH'], { encoding: 'utf8' }).stdout ?? '');

const view = (m) => m.ev(`({
  proxy: document.querySelector('[data-proxy-state]')?.textContent,
  net: document.querySelector('[data-net-state]')?.textContent,
  http: [...document.querySelectorAll('[data-flow]')].map((e) => e.textContent.slice(0, 100)),
  conns: [...document.querySelectorAll('[data-conn]')].map((e) => ({ prog: e.dataset.prog, peer: e.dataset.peer, sent: e.dataset.sent, recv: e.dataset.recv, text: e.textContent.replace(/\\s+/g, ' ').slice(0, 140) })),
})`);
const short = (v) => JSON.stringify({ proxy: v.proxy, net: v.net, http: v.http, conns: v.conns });
// 목적지 서버가 이 프로세스 안이라 비동기로
const curlExe = (args) => new Promise((r) => { const c = spawn('curl.exe', ['--max-time', '15', '-s', '-o', 'NUL', '-w', '%{http_code}', ...args]); let o = ''; c.stdout.on('data', (b) => { o += b; }); c.on('exit', (status) => r(`종료 ${status}, 코드 ${o}`)); });
const click = (w, sel) => w.ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);
const wcount = (w) => w.ev(`document.querySelector('[data-widget-count]')?.textContent`);

async function path1() {
  const d = await dest();
  const pipe = pipeName('rep1');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    const w = await app.page('widget');
    log(`경로 1: 앱 pid ${app.pid}, 프록시 127.0.0.1:${app.port}, 목적지 127.0.0.1:${d.port}`);
    log(`경로 1: curl.exe POST → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, '--data-binary', 'hello-sumun', `http://127.0.0.1:${d.port}/submit?token=REPMARK`])}`);
    log(`경로 1: curl.exe CONNECT(-p) → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, '-p', `http://127.0.0.1:${d.port}/through-tunnel`])}`);
    col = await replay(collectorExe(), pipe, [
      proc(5000, IMG('curl.exe')), dns(5000, 'example.com', '192.0.2.10;'), ...conn(5000, '192.0.2.10', 80, 86, 935),
      proc(6000, IMG('evil.exe')), dns(6000, 'evil.example', '192.0.2.10;'),
      proc(7000, IMG('other.exe')), ...conn(7000, '192.0.2.10', 443, 50, 60),
      ...conn(5000, '127.0.0.1', 8080, 99, 99),
    ]);
    await waitFor(async () => (await view(m)).conns.length >= 2, 30000, '경로 1: 연결 줄 2');
    await sleep(1500);
    log(`경로 1: 화면 ${short(await view(m))}`);
    log(`경로 1: 위젯 건수 ${await wcount(w)}, 멈춤 클릭 ${await click(w, 'button[data-action="pause"]')}`);
    await sleep(1000);
    log(`경로 1: 멈춤 중 curl.exe → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/while-paused`])}`);
    col.add([proc(8000, IMG('paused.exe')), ...conn(8000, '192.0.2.20', 80, 1, 1)]);
    await sleep(2500);
    const p = await view(m);
    log(`경로 1: 멈춤 중 화면 proxy=${JSON.stringify(p.proxy)}, HTTP 줄 ${p.http.length}, paused.exe 줄 ${p.conns.filter((c) => /paused\.exe/.test(c.prog ?? '')).length}, 위젯 건수 ${await wcount(w)}`);
    log(`경로 1: 재개 클릭 ${await click(w, 'button[data-action="pause"]')}`);
    await sleep(1000);
    col.add([proc(8100, IMG('resumed.exe')), ...conn(8100, '192.0.2.21', 80, 2, 3)]);
    log(`경로 1: 재개 뒤 curl.exe → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/after-resume`])}`);
    await sleep(2500);
    const r = await view(m);
    log(`경로 1: 재개 뒤 HTTP 줄 ${r.http.length}, resumed.exe 줄 ${JSON.stringify(r.conns.filter((c) => /resumed\.exe/.test(c.prog ?? '')))}, 위젯 건수 ${await wcount(w)}`);
  } finally {
    try { d.close?.(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
  }
}

async function path2() {
  const d = await dest();
  const pipe = pipeName('rep2');
  const name = pipe.replace(/^\\\\\.\\pipe\\/, '');
  // 별도 일반 프로그램(PowerShell)이 같은 이름 파이프 서버를 먼저 연다 — 붙는 쪽에 가짜 글자를 보냄
  const ps = `$s = New-Object System.IO.Pipes.NamedPipeServerStream('${name}', 'Out', 10, 'Byte', 'Asynchronous'); [Console]::Out.WriteLine('ready'); ` +
    `while ($true) { $s.WaitForConnection(); try { $w = New-Object System.IO.StreamWriter($s); $w.WriteLine('{"provider":"Microsoft-Windows-Kernel-Process","id":1,"header_pid":4,"data":{"ProcessID":"5000","ImageName":"FAKE-MARK-2.exe"}}'); $w.Flush() } catch {}; try { $s.Disconnect() } catch {} }`;
  const fake = spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => fake.stdout.once('data', r));
  log(`경로 2: 가짜 PowerShell pid ${fake.pid}가 ${name} 를 먼저 쥠`);
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    const s = await waitFor(async () => { const v = await view(m); return /수집기 확인 실패/.test(v.net ?? '') ? v : null; }, 30000, '경로 2: 수집기 확인 실패');
    log(`경로 2: 화면 ${short(s)} (FAKE-MARK-2 글자 ${JSON.stringify(s).includes('FAKE-MARK-2') ? '있음' : '없음'})`);
    log(`경로 2: 가짜가 있는 동안 curl.exe → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/while-fake`])}`);
    spawnSync('taskkill.exe', ['/PID', String(fake.pid), '/T', '/F'], { stdio: 'ignore' });
    log('경로 2: 가짜 끝냄 → 진짜(기록 재생) 띄움');
    col = await replay(collectorExe(), pipe, [proc(5100, IMG('real.exe')), ...conn(5100, '192.0.2.30', 80, 5, 6)]);
    const t = Date.now();
    await waitFor(async () => /연결됨/.test((await view(m)).net ?? ''), 30000, '경로 2: 진짜에 붙음');
    await waitFor(async () => (await view(m)).conns.some((c) => /real\.exe/.test(c.prog ?? '')), 10000, '경로 2: 진짜 줄');
    const v = await view(m);
    log(`경로 2: ${Date.now() - t}ms 뒤 화면 ${short(v)} (FAKE-MARK-2 글자 ${JSON.stringify(v).includes('FAKE-MARK-2') ? '있음' : '없음'})`);
  } finally {
    if (fake.exitCode === null) spawnSync('taskkill.exe', ['/PID', String(fake.pid), '/T', '/F'], { stdio: 'ignore' });
    try { d.close?.(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
  }
}

async function path3() {
  const d = await dest();
  const pipe = pipeName('rep3');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    let uac = false;
    const s = await waitFor(async () => { uac ||= consent(); const v = await view(m); return /수집기 없음/.test(v.net ?? '') ? v : null; }, 30000, '경로 3: 수집기 없음');
    for (let i = 0; i < 6; i++) { uac ||= consent(); await sleep(500); }
    log(`경로 3: 화면 ${short(s)}, consent.exe ${uac ? '보임' : '0'}`);
    log(`경로 3: curl.exe → ${await curlExe(['-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/no-collector`])}`);
    const RLO = String.fromCharCode(0x202e);
    col = await replay(collectorExe(), pipe, [proc(5200, IMG(`gpj.${RLO}exe.txt`)), dns(5200, '<img src=x onerror=alert(1)>.example', '192.0.2.40;'), ...conn(5200, '192.0.2.40', 80, 10, 20)]);
    await waitFor(async () => (await view(m)).conns.length >= 1, 30000, '경로 3: 뒤에 뜬 수집기 줄');
    await sleep(1000);
    log(`경로 3: 붙은 뒤 화면 ${short(await view(m))}, 연결 줄 안 img·script ${await m.ev('document.querySelectorAll("[data-conn] img, [data-conn] script").length')}`);
  } finally {
    try { d.close?.(); } finally { try { if (col) await col.close(); } finally { await app.close(); } }
  }
}

async function path4() {
  const pipe = pipeName('rep4');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    col = spawn(collectorExe(), ['--etw', `--pipe=${pipe}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    col.stdout.on('data', (b) => { out += b; });
    col.stderr.on('data', (b) => { out += b; });
    await sleep(5000);
    log(`경로 4: 수집기 --etw pid ${col.pid}, 5초 뒤 종료 코드 ${col.exitCode}, 출력 ${JSON.stringify(out.slice(0, 300))}`);
    log(`경로 4: curl.exe --noproxy * http://example.com → ${await curlExe(['--noproxy', '*', 'http://example.com'])}`);
    await sleep(5000);
    const v = await view(m);
    log(`경로 4: 상태 ${JSON.stringify(v.net)}, 연결 줄 ${v.conns.length}, curl.exe 줄 ${v.conns.filter((c) => /curl\.exe/i.test(c.prog ?? '')).length}`);
  } finally {
    if (col && col.exitCode === null) spawnSync('taskkill.exe', ['/PID', String(col.pid), '/T', '/F'], { stdio: 'ignore' });
    await app.close();
  }
}

for (const [n, f] of [['1', path1], ['2', path2], ['3', path3], ['4', path4]]) {
  try { await f(); } catch (e) { log(`경로 ${n}: 오류 ${e?.message ?? e}`); }
}
log('끝');
