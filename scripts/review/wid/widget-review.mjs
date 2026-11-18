// [WID 검토] 위젯 줄에 경로·쿼리가 새는 입력과 실행 요소 검사 범위 확인(검토 에이전트, 읽기 전용 — src/ui/test 수정 없음)
// 실행: node scripts/review/wid/widget-review.mjs
// A: ui/text.js + ui/widget.js 순수 함수(widgetLine)에 여러 기록 URL을 넣어 위젯 줄 글자를 본다.
// B: 이번 빌드 앱을 원격 디버깅으로 켜고, 프록시에 날것 요청을 보내 위젯 화면의 줄 글자·실행 요소·멈춤 상태를 본다. 끝나면 프로세스를 정리한다.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, build, freePort, waitFor, sleep, connectResult } from '../../../test/core/_app.mjs';

// ---------- A ----------
const ctx = vm.createContext({ URL });
vm.runInContext(readFileSync(path.join(ROOT, 'ui/text.js'), 'utf8') + '\n' + readFileSync(path.join(ROOT, 'ui/widget.js'), 'utf8'), ctx);
const urls = [
  'http://127.0.0.1:8080/submit?token=SECRET',
  'http://user:pw@host.example/p?q=SECRET',
  '/login?password=SECRET',            // 프록시에 origin-form으로 온 요청(코어는 거절하되 target 그대로 기록)
  '//host.example/p?password=SECRET',  // scheme-relative
  'http:/host.example/p?password=SECRET',
  'http://user:pa?ss@host.example/',   // 사용자 정보 안의 ?
  'host.example/p?secret=SECRET:443',  // CONNECT 대상(거절 줄)
];
console.log('A. widgetLine 결과');
for (const u of urls) {
  const l = ctx.widgetLine({ url: u, method: 'GET', status: 200 });
  console.log(`  ${JSON.stringify(u)} → host ${JSON.stringify(l.host)}${l.host.includes('SECRET') || l.host.includes('pa') && u.includes('pa?ss') ? '  ← 새어 보임' : ''}`);
}

// ---------- B ----------
async function attach(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0; const pending = new Map();
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const ev = (expression) => new Promise((r) => { const id = ++seq; const tm = setTimeout(() => { pending.delete(id); r('시간 초과'); }, 10000); pending.set(id, (j) => { clearTimeout(tm); r(j.result?.exceptionDetails ? `예외` : j.result?.result?.value); }); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
  return { ev, close: () => { try { ws.close(); } catch {} } };
}
function raw(port, s) {
  return new Promise((res) => { const k = net.connect({ host: '127.0.0.1', port }); let out = ''; k.on('data', (d) => { out += d; }); k.on('error', () => res(out)); k.on('close', () => res(out)); k.on('connect', () => k.write(Buffer.from(s, 'utf8'))); setTimeout(() => k.destroy(), 4000); });
}

const exe = build();
const port = await freePort();
let D = await freePort(); while (D === port) D = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid-review-'));
const child = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
const kill = (f) => spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', ...(f ? ['/F'] : [])], { stdio: 'ignore' });
let w;
try {
  const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
  const t = await waitFor(async () => (await pages()).find((p) => p.url.includes('/widget.html')), 30000, '위젯 page');
  w = await attach(t);
  const sends = [
    'GET /login?password=SECRET1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n',
    'GET //h.example/p?password=SECRET2 HTTP/1.1\r\nHost: x\r\n\r\n',
    'CONNECT h.example/p?secret=SECRET3:443 HTTP/1.1\r\nHost: x\r\n\r\n',
    // 실행 요소 검사 목록(img,svg,script,iframe,a[href],[onload],[onerror]) 밖의 모양
    `CONNECT <details/open/ontoggle=__TAURI_INTERNALS__.invoke('set_paused',{paused:true})>:443 HTTP/1.1\r\nHost: x\r\n\r\n`,
    `CONNECT <input/autofocus/onfocus=__TAURI_INTERNALS__.invoke('set_paused',{paused:true})>:443 HTTP/1.1\r\nHost: x\r\n\r\n`,
  ];
  for (const s of sends) await raw(port, s);
  await sleep(2500);
  const out = JSON.parse(await w.ev(`JSON.stringify({
    rows: [...document.querySelectorAll('[data-widget-flow]')].map((e) => e.textContent),
    anyElem: document.querySelector('[data-widget-rows]').querySelectorAll('*:not(li):not(span)').length,
    anyOn: [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length })`));
  const paused = await w.ev(`window.__TAURI_INTERNALS__.invoke('paused').then(String)`);
  console.log('B. 실제 위젯 화면');
  for (const r of out.rows) console.log(`  줄: ${JSON.stringify(r)}${/SECRET/.test(r) ? '  ← 쿼리/경로 보임' : ''}`);
  console.log(`  줄 목록 안 li·span 밖 요소 수: ${out.anyElem}, 문서 전체 on* 속성 요소 수: ${out.anyOn}, paused: ${paused}`);
} finally {
  w?.close();
  kill(false); await sleep(3000); kill(true);
  await waitFor(async () => (await connectResult('127.0.0.1', port)) !== 'connected' && (await connectResult('127.0.0.1', D)) !== 'connected', 30000, '포트 닫힘').catch(() => {});
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  console.log(`정리: 프로세스 ${child.pid} 종료 요청, 임시 폴더 삭제`);
}
