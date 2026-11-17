// [WID 검토] 실험 앱 widprobe(main + widget(늘 위·작업 표시줄 없음·테두리 없음) + 트레이, tauri 2.12.5 — 같은 폴더 widprobe/)로
// 위젯 창이 생겼을 때의 권한·원격 디버깅·저장소 공유·이동·창 스타일·창 닫기 뒤 프로세스·포트를 잰다.
// 빌드: (widprobe 폴더에서) cargo build --offline --target-dir %LOCALAPPDATA%\Temp\sumun-wid-review\target
// 실행: node scripts/probe/wid-review/widprobe.mjs [noguard|guard]
//   noguard: 위젯 창에 on_navigation 없음(Tauri 기본). guard: 위젯에도 main과 같은 own_page 차단.
// 포트는 127.0.0.1 20000~39999. 바깥 요청 없음. 끝나면 프로세스·포트·임시 폴더 정리를 확인한다.
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { freePort, sleep, waitFor, connectResult } from '../../../test/core/_app.mjs';

const mode = process.argv[2] ?? 'noguard';
const EXE = path.join(process.env.LOCALAPPDATA, 'Temp', 'sumun-wid-review', 'target', 'debug', 'widprobe.exe');
if (!existsSync(EXE)) throw new Error(`먼저 빌드: ${EXE}`);
const log = (k, v) => console.log(`${k}\t${typeof v === 'string' ? v : JSON.stringify(v)}`);

// 목적지
const heads = [];
let conns = 0;
const dest = net.createServer((k) => {
  conns++;
  let buf = Buffer.alloc(0);
  k.on('error', () => {});
  k.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    heads.push(buf.subarray(0, i).toString('latin1').split('\r\n')[0]);
    const body = '<!doctype html><title>DEST</title><p>dest page</p>';
    k.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
  });
});
const D = await freePort();
await new Promise((r) => dest.listen({ host: '127.0.0.1', port: D }, r));

const P = await freePort();
let G = await freePort();
while (G === P) G = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid-review-'));
const TIP = `sumun 12건 · ${'‮'}moc.elgoog · ${'a'.repeat(140)}`;
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${G}`, WEBVIEW2_USER_DATA_FOLDER: dir, WIDPROBE_TIP: TIP };
const child = spawn(EXE, [`--port=${P}`, ...(mode === 'guard' ? ['--widget-guard'] : [])], { env, stdio: 'ignore' });
const alive = () => spawnSync('tasklist.exe', ['/FI', `PID eq ${child.pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(child.pid));
const styles = (close = '') => JSON.parse(spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join('scripts', 'probe', 'wid-review', 'winstyle.ps1'), '-ProcId', String(child.pid), ...(close ? ['-Close', close] : [])], { encoding: 'utf8' }).stdout.trim() || '[]');

async function pages() {
  try { return (await (await fetch(`http://127.0.0.1:${G}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; }
}
function cdp(wsUrl) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pend = new Map();
    ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pend.has(j.id)) { pend.get(j.id)(j); pend.delete(j.id); } };
    ws.onerror = rej;
    ws.onopen = () => res({
      ev: (expression) => new Promise((r) => {
        const id = ++seq;
        pend.set(id, (j) => r(j.result?.exceptionDetails ? `예외: ${j.result.exceptionDetails.exception?.description ?? ''}` : j.result?.result?.value));
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
        setTimeout(() => r('시간 초과'), 5000);
      }),
      close: () => ws.close(),
    });
  });
}
const inv = (cmd, args = {}) => `window.__TAURI_INTERNALS__ ? window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => 'ok ' + JSON.stringify(v), (e) => 'err ' + String(e).slice(0, 160)) : 'no __TAURI_INTERNALS__'`;

try {
  const list = await waitFor(async () => { const l = await pages(); return l.some((t) => t.title === 'widprobe-main') && l.some((t) => t.title === 'widprobe-widget') ? l : null; }, 60000, 'page 2개');
  log('모드', mode);
  log('원격 디버깅 page 대상', list.map((t) => `${t.title} ${t.url}`));
  const byTitle = (s) => list.find((t) => t.title === s);
  const main = await cdp(byTitle('widprobe-main').webSocketDebuggerUrl);
  const wid = await cdp(byTitle('widprobe-widget').webSocketDebuggerUrl);
  await sleep(1000);
  log('창 스타일(시작 직후)', styles());

  for (const [name, c] of [['main', main], ['widget', wid]]) {
    for (const [cmd, args] of [['ping'], ['secret'], ['plugin:window|set_always_on_top', { label: 'widget', value: false }], ['plugin:window|set_ignore_cursor_events', { label: 'widget', value: true }], ['plugin:webview|create_webview_window', { options: { label: 'x', url: 'index.html' } }], ['plugin:tray|set_tooltip', { rid: 1, tooltip: 'x' }], ['plugin:event|emit', { event: 'x', payload: 1 }], ['plugin:app|version'], ['nope']]) {
      log(`[${name}] invoke ${cmd}`, await c.ev(inv(cmd, args)));
    }
  }
  // 저장소 공유: 위젯에서 쓴 localStorage를 main에서 읽는다
  await wid.ev(`localStorage.setItem('wid', 'W-MARK'), 1`);
  log('main이 읽은 위젯 localStorage', await main.ev(`localStorage.getItem('wid')`));
  log('웹뷰 프로필 폴더(임시 dir 아래 EBWebView 있음)', existsSync(path.join(dir, 'EBWebView')));

  // 위젯 이동
  const c0 = conns;
  const h0 = heads.length;
  await wid.ev(`setTimeout(() => { location.href = 'http://127.0.0.1:${D}/widget-nav?secret=1' }, 0), 1`);
  await sleep(2000);
  const after = await pages();
  log(`[widget] location.href 이동 → 목적지 연결 ${conns - c0}`, heads.slice(h0));
  log('[widget] 이동 뒤 page 대상', after.map((t) => `${t.title} ${t.url}`));
  const moved = after.find((t) => t.url.includes(`:${D}/`));
  if (moved) {
    const ext = await cdp(moved.webSocketDebuggerUrl);
    log('[밖 페이지(위젯 안)] __TAURI_INTERNALS__ 있음', await ext.ev(`typeof window.__TAURI_INTERNALS__`));
    log('[밖 페이지(위젯 안)] invoke ping', await ext.ev(inv('ping')));
    log('[밖 페이지(위젯 안)] invoke secret', await ext.ev(inv('secret')));
    ext.close();
  }
  log('창 스타일(이동 뒤)', styles());

  // 창 닫기: main에 WM_CLOSE → 프로세스·포트
  main.close();
  wid.close();
  styles('widprobe-main');
  await sleep(3000);
  log('main 닫은 뒤: 프로세스 살아 있음 / 127.0.0.1:P 포트', `${alive()} / ${await connectResult('127.0.0.1', P)}`);
  log('main 닫은 뒤 창', styles());
  styles('widprobe-widget');
  styles('DEST');
  await sleep(3000);
  log('위젯도 닫은 뒤: 프로세스 살아 있음 / 포트', `${alive()} / ${await connectResult('127.0.0.1', P)}`);
} finally {
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  await waitFor(async () => (await connectResult('127.0.0.1', G)) !== 'connected' && (await connectResult('127.0.0.1', P)) !== 'connected', 30000, '포트 닫힘');
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  dest.close();
}
console.log(`정리 확인: widprobe 프로세스 ${alive() ? '남음' : '없음'}, 디버깅·앱 포트 닫힘, 임시 폴더 ${existsSync(dir) ? '남음' : '지움'}`);
