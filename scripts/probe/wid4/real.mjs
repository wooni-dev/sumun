// [WID-4 실측] 실제 sumun의 위젯 표시를 실제 클라이언트(curl)와 실제 마우스로 본다(E599 — O31, E600 [탐색]).
// 실행: node scripts/probe/wid4/real.mjs [캡처 저장 경로]   (다른 sumun이 켜져 있지 않을 때, 실행 중에는 마우스·키보드를 건드리지 않는다)
// - 실제 curl: 평문 GET(쿼리 표식) 하나, CONNECT 터널(curl -p) 하나 → 위젯에 두 줄·건수 2, 위젯 DOM에 표식·경로 0.
// - 실제 마우스: 위젯의 기록 멈춤 단추를 클릭(위젯은 늘 위 창이라 그 사각형 안 클릭은 위젯이 받는다 — 단추가 위젯 사각형 안일 때만) →
//   코어 paused 참·main 상태 "기록 멈춤"·앞 창 그대로 → 다시 클릭 → 재개. 키 입력은 보내지 않는다.
// - E600 [탐색]: curl 끝 → 위젯 줄이 보일 때까지 ms, 위젯 힙 스냅샷(GC 뒤)에 쿼리 표식 글자 수, 위젯 화면 캡처(PNG).
// 앱은 직접 켠다(임시 웹뷰 폴더, 원격 디버깅). 목적지는 127.0.0.1의 http 서버 — 바깥 인터넷 없음.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, freePort, waitFor, sleep, curl } from '../../../test/core/_app.mjs';
import { wins, byTitle } from '../../../test/wid/_win.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const runPs = (file, args) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8' }).stdout.trim();
const win3 = (...a) => runPs(path.join(HERE, '..', 'wid3-review', 'win3.ps1'), a);
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'OK ' : 'NG '} ${name}\t${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); };
const MARK = 'WID4REAL';

// CDP 대상 하나: 명령과 이벤트(힙 스냅샷 조각)
async function cdp(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } else if (j.method) for (const f of listeners) f(j);
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  return { send, ev, on: (f) => listeners.add(f), close: () => ws.close() };
}

const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end('ok')); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const dport = server.address().port;
const exe = build();
const port = await freePort();
let D = await freePort();
while (D === port) D = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid4-real-'));
const child = spawn(exe, [`--port=${port}`], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${D}`, WEBVIEW2_USER_DATA_FOLDER: dir }, stdio: 'ignore' });
const pid = child.pid;
const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${D}/json/list`)).json()).filter((t) => t.type === 'page'); } catch { return []; } };
let m, w;
try {
  const both = await waitFor(async () => { const p = await pages(); const wt = p.find((t) => t.url.includes('/widget.html')); const mt = p.find((t) => t.url.startsWith('http://tauri.localhost/') && t !== wt); return wt && mt ? { mt, wt } : null; }, 30000, 'main·위젯 page');
  m = await cdp(both.mt);
  w = await cdp(both.wt);
  await waitFor(async () => String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('켜짐'), 20000, 'main 켜짐');
  await waitFor(async () => byTitle(wins(pid), 'sumun 위젯')?.visible, 10000, '위젯 보임');
  const rows = () => w.ev('[...document.querySelectorAll("[data-widget-flow]")].map((e) => e.textContent)');
  const count = async () => Number(String(await w.ev('document.querySelector("[data-widget-count]")?.textContent ?? ""')).replace(/[^0-9]/g, '') || -1);

  // ① 실제 curl 평문(쿼리 표식) → 위젯 줄까지 시간
  const r1 = await curl(['-x', `http://127.0.0.1:${port}`, `http://127.0.0.1:${dport}/secret-path?token=${MARK}`]);
  const t1 = Date.now();
  let ms1 = null;
  try { await waitFor(async () => (await rows()).some((t) => t.includes(`127.0.0.1:${dport}`)), 2000, '위젯 평문 줄'); ms1 = Date.now() - t1; } catch {}
  check('실제 curl 평문 → 2초 안에 위젯 줄(호스트)', r1.code === '200' && ms1 != null, { code: r1.code, ms: ms1 });
  // ② 실제 curl CONNECT 터널
  const r2 = await curl(['-x', `http://127.0.0.1:${port}`, '-p', `http://localhost:${dport}/through-tunnel`]);
  let ok2 = false;
  try { await waitFor(async () => (await rows()).some((t) => t.startsWith('CONNECT') && t.includes(`localhost:${dport}`)), 2000, '위젯 CONNECT 줄'); ok2 = true; } catch {}
  check('실제 curl CONNECT → 2초 안에 위젯 CONNECT 줄', r2.code === '200' && ok2, { code: r2.code, rows: await rows() });
  const html = String(await w.ev('document.documentElement.outerHTML'));
  check('위젯 DOM 글자·속성에 쿼리 표식·경로 0, 건수 2', !html.includes(MARK) && !html.includes('secret-path') && !html.includes('through-tunnel') && (await count()) === 2, { mark: html.includes(MARK), path: html.includes('secret-path'), count: await count() });

  // ③ 실제 마우스로 위젯 멈춤 단추 클릭 → 코어 멈춤·main 상태·앞 창 그대로
  const dpr = await w.ev('devicePixelRatio');
  const b = await w.ev('(() => { const r = document.querySelector(\'button[data-action="pause"]\').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
  let info = wins(pid);
  const ww = byTitle(info, 'sumun 위젯');
  const px = Math.round(ww.x + b.x * dpr);
  const py = Math.round(ww.y + b.y * dpr);
  const inside = px > ww.x && px < ww.x + ww.w && py > ww.y && py < ww.y + ww.h;
  check('긍정 전제: 단추 자리가 위젯 사각형 안', inside, { px, py, widget: [ww.x, ww.y, ww.w, ww.h], dpr });
  if (inside) {
    const fg0 = info.fg;
    const paused = () => m.ev('window.__TAURI_INTERNALS__.invoke("paused")');
    win3('-Action', 'click', '-X', String(px), '-Y', String(py));
    let on = false;
    try { await waitFor(async () => (await paused()) === true && String(await m.ev('document.querySelector("[data-proxy-state]")?.textContent ?? ""')).includes('기록 멈춤'), 2000, '멈춤'); on = true; } catch {}
    info = wins(pid);
    check('위젯 단추 실제 클릭 → 코어 멈춤·main "기록 멈춤"·위젯 단추 글자, 앞 창 그대로', on && info.fg === fg0 && info.fg !== ww.hwnd, { on, btn: await w.ev('document.querySelector(\'button[data-action="pause"]\').textContent'), fg0, fg: info.fg, widget: ww.hwnd });
    win3('-Action', 'click', '-X', String(px), '-Y', String(py));
    let off = false;
    try { await waitFor(async () => (await paused()) === false, 2000, '재개'); off = true; } catch {}
    check('다시 클릭 → 재개', off, { off });
  }

  // E600 [탐색]: 힙 스냅샷(GC 뒤)의 표식 글자 수, 위젯 캡처
  await w.send('HeapProfiler.collectGarbage');
  let snap = '';
  w.on((j) => { if (j.method === 'HeapProfiler.addHeapSnapshotChunk') snap += j.params.chunk; });
  await w.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  const hits = snap.split(MARK).length - 1;
  console.log(`E600 [탐색] 평문 curl 끝 → 위젯 줄 ${ms1}ms, 위젯 힙 스냅샷 ${(snap.length / 1048576).toFixed(1)}MB 중 표식 "${MARK}" ${hits}번`);
  const shot = (await w.send('Page.captureScreenshot', { format: 'png' })).result?.data;
  const out = process.argv[2];
  if (shot && out) { writeFileSync(out, Buffer.from(shot, 'base64')); console.log(`E600 [탐색] 위젯 캡처 → ${out}`); }
} finally {
  try { m?.close(); w?.close(); } catch {}
  spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  server.close();
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  const left = spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq sumun.exe', '/NH'], { encoding: 'utf8' }).stdout;
  console.log(`끝난 뒤 sumun.exe: ${left.includes('sumun.exe') ? left.trim() : '0개'}`);
}
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? `결과: NG ${bad.length}개 — ${bad.map((x) => x.name).join(', ')}` : '결과: 모두 OK');
