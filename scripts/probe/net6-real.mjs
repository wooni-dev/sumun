// [NET-6] E797 실제 클라이언트 실측(O31): main 창 연결 칸에 무엇이 보이는지 실제 curl.exe로 본다.
// 실행: node scripts/probe/net6-real.mjs
// A. 디버그 앱 + 디버그 수집기(--replay: curl.exe 연결 사건 하나) + 프록시를 거친 실제 curl.exe(평문 HTTP, 로컬 목적지)
//    → HTTP 목록 줄과 연결 칸 줄이 따로 보이는지, 연결 칸 글자.
// B. 디버그 앱 + 일반 권한 디버그 수집기 --etw + 실제 `curl.exe --noproxy * http://example.com`
//    → 연결 칸 상태 문구와 curl.exe 줄(일반 권한 ETW가 안 되면 수집기 종료 코드·오류 글자와 상태 문구).
// 시험 재생 주소는 192.0.2.x만. 만드는 것은 임시 폴더뿐이고 끝에 지운다.
import { spawn, spawnSync } from 'node:child_process';
import { appExe, collectorExe, launch, replay, pipeName, proc, IMG, dest } from '../../test/net/_net4d.mjs';
import { waitFor, sleep } from '../../test/core/_app.mjs';

const t0 = Date.now();
const log = (s) => console.log(`[${String(Date.now() - t0).padStart(6)}ms] ${s}`);
const ip4 = (s) => String(s.split('.').map(Number).reduce((a, b, i) => a + b * 2 ** (8 * i), 0));
const be16 = (n) => String(((n & 0xff) << 8) | (n >> 8));
const tcp = (id, pid, addr, port, size) => ({ provider: 'Microsoft-Windows-Kernel-Network', id, header_pid: 4,
  data: { PID: String(pid), size: String(size), daddr: ip4(addr), saddr: ip4('192.0.2.200'), dport: be16(port), sport: be16(50000) } });
const dns = (pid, name, results) => ({ provider: 'Microsoft-Windows-DNS-Client', id: 3008, header_pid: pid, data: { QueryName: name, QueryResults: results } });

const view = (m) => m.ev(`({
  state: document.querySelector('[data-net-state]')?.textContent,
  paused: document.querySelector('[data-net-paused]')?.textContent,
  http: [...document.querySelectorAll('[data-flow]')].map((e) => e.textContent.slice(0, 120)),
  conns: [...document.querySelectorAll('[data-conn]')].map((e) => ({ kind: e.querySelector('[data-kind]')?.textContent,
    cols: Object.fromEntries([...e.querySelectorAll('[data-col]')].map((c) => [c.dataset.col, c.innerText.slice(0, 120)])) })),
})`);
// 목적지 서버가 이 프로세스 안이라 spawnSync는 서로 기다림 — 비동기로
const curlExe = (args) => new Promise((r) => { const c = spawn('curl.exe', ['--max-time', '15', ...args]); let o = ''; c.stdout.on('data', (b) => { o += b; }); c.on('exit', (status) => r({ status, stdout: o })); });

// ---------- A ----------
{
  const d = await dest();
  const pipe = pipeName('n6realA');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    log(`A: 앱 pid ${app.pid}, 프록시 ${app.port}, 목적지 ${d.port}`);
    col = await replay(collectorExe(), pipe, [proc(6000, IMG('curl.exe')), dns(6000, 'example.com', '192.0.2.10;'), tcp(12, 6000, '192.0.2.10', 80, 0), tcp(10, 6000, '192.0.2.10', 80, 77), tcp(11, 6000, '192.0.2.10', 80, 1234)]);
    const r = await curlExe(['-s', '-o', 'NUL', '-w', '%{http_code}', '-x', `http://127.0.0.1:${app.port}`, `http://127.0.0.1:${d.port}/net6-real`]);
    log(`A: curl.exe -x 프록시 → 종료 ${r.status}, 코드 ${r.stdout}`);
    await waitFor(async () => { const v = await view(m); return v.conns.length >= 1 && v.http.length >= 1; }, 30000, 'A: HTTP 줄과 연결 줄');
    await sleep(1500);
    log(`A: 화면 ${JSON.stringify(await view(m), null, 1)}`);
  } finally {
    if (col) await col.close();
    await app.close();
    d.close?.();
  }
}

// ---------- B ----------
{
  const pipe = pipeName('n6realB');
  const app = await launch(appExe(), { pipe });
  let col;
  try {
    const m = await app.page('main');
    log(`B: 앱 pid ${app.pid}`);
    col = spawn(collectorExe(), ['--etw', `--pipe=${pipe}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    col.stdout.on('data', (b) => { out += b; });
    col.stderr.on('data', (b) => { out += b; });
    let code = null;
    col.on('exit', (c) => { code = c; });
    await sleep(5000);
    log(`B: 수집기 --etw pid ${col.pid}, 5초 뒤 종료 코드 ${code}, 출력 ${JSON.stringify(out.slice(0, 400))}`);
    log(`B: 상태(curl 전) ${JSON.stringify((await view(m)).state)}`);
    const r = await curlExe(['-s', '-o', 'NUL', '-w', '%{http_code}', '--noproxy', '*', 'http://example.com']);
    log(`B: curl.exe --noproxy * http://example.com → 종료 ${r.status}, 코드 ${r.stdout}`);
    await sleep(5000);
    const v = await view(m);
    log(`B: 상태(curl 뒤) ${JSON.stringify(v.state)}, 연결 줄 ${v.conns.length}, curl.exe 줄 ${JSON.stringify(v.conns.filter((c) => /curl\.exe/i.test(c.cols.prog ?? '')), null, 1)}`);
  } finally {
    if (col && col.exitCode === null) spawnSync('taskkill.exe', ['/PID', String(col.pid), '/T', '/F'], { stdio: 'ignore' });
    await app.close();
  }
}
log('끝');
