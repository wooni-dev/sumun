// [WID-3 검토] 실험 앱 wid3probe(같은 폴더 wid3probe/, tauri 2.12.5)로 위젯 창 틀의 동작을 잰다.
// 빌드: (wid3probe 폴더에서) cargo build --offline --target-dir %LOCALAPPDATA%\Temp\sumun-wid3-review\target
// 실행: node scripts/probe/wid3-review/wid3probe.mjs <base|focusable|offscreen|reshow>
//   base      : 위젯 focusable(false)·테두리 없음·늘 위·작업 표시줄 없음 — 실제 클릭·끌기·키 입력, 권한(label 인자), 같은 출처 이동, 창 사이 통신, CSP, 최소화·닫기
//   focusable : --focusable --decorated(보통 창) — 같은 클릭 시험의 긍정 전제(클릭하면 앞 창이 바뀌는 것을 잡는가)
//   offscreen : --pos=-3000,-3000 --size=1,1 — 화면 밖·아주 작은 위젯이 그대로 만들어지는가
//   reshow    : --reshow-ms=3000 — Rust의 hide→show, set_focus가 앞 창을 빼앗는가
// 실제 마우스·키 입력을 짧게 보낸다(커서 위치는 되돌림). 포트는 127.0.0.1만. 바깥 요청 없음. 끝나면 정리를 확인한다.
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { freePort, sleep, waitFor, connectResult } from '../../../test/core/_app.mjs';

const mode = process.argv[2] ?? 'base';
const HERE = path.join('scripts', 'probe', 'wid3-review');
const EXE = path.join(process.env.LOCALAPPDATA, 'Temp', 'sumun-wid3-review', 'target', 'debug', 'wid3probe.exe');
if (!existsSync(EXE)) throw new Error(`먼저 빌드: ${EXE}`);
const log = (k, v) => console.log(`${k}\t${typeof v === 'string' ? v : JSON.stringify(v)}`);
const ps = (args) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'win3.ps1'), ...args], { encoding: 'utf8' }).stdout.trim();
const psj = (args) => { try { return JSON.parse(ps(args) || 'null'); } catch { return null; } };

const P = await freePort();
let G = await freePort();
while (G === P) G = await freePort();
const dir = mkdtempSync(path.join(os.tmpdir(), 'sumun-wid3-review-'));
const formOut = path.join(dir, 'form.txt');
const extra = { base: [], focusable: ['--focusable', '--decorated'], offscreen: ['--pos=-3000,-3000', '--size=1,1'], reshow: ['--reshow-ms=3000'] }[mode];
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${G}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'wv') };
const form = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'win3.ps1'), '-Action', 'form', '-Out', formOut, '-Seconds', '60'], { stdio: 'ignore' });
const child = spawn(EXE, [`--port=${P}`, ...extra], { env, stdio: 'ignore' });
const alive = (pid) => spawnSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(pid));
const styles = (title = '', op = '') => psj(['-Action', 'styles', '-ProcId', String(child.pid), ...(title ? ['-Title', title, '-Op', op] : [])]) ?? [];
const win = (t) => styles().find((w) => w.title === t);
const fg = () => psj(['-Action', 'fg']);
const formText = () => { try { return readFileSync(formOut, 'utf8'); } catch { return null; } };
// 키 입력은 앞 창이 시험 창이나 실험 앱일 때만 보낸다(사용자 프로그램에 글자가 가지 않게)
const keys = (t) => { const f = fg(); if (f && (f.title === 'WID3-FG' || f.pid === child.pid)) { ps(['-Action', 'keys', '-Text', t]); return 'sent'; } return 'skipped(fg=' + (f?.title ?? '?') + ')'; };
const center = (w) => [w.x + Math.floor(w.w / 2), w.y + Math.floor(w.h / 2)];

async function targets() {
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
const inv = (cmd, args = {}) => `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => 'ok ' + JSON.stringify(v), (e) => 'err ' + String(e).slice(0, 120))`;

try {
  // 시험 창(앞 창 역할)
  const fw = await waitFor(async () => psj(['-Action', 'styles', '-ProcId', String(form.pid)])?.find((w) => w.title === 'WID3-FG'), 20000, '시험 창');
  const list = await waitFor(async () => { const l = await targets(); return l.some((t) => t.title === 'wid3probe-main') && l.some((t) => t.title === 'wid3probe-widget') ? l : null; }, 60000, 'page 2개');
  const mainT = list.find((t) => t.title === 'wid3probe-main');
  const widT = list.find((t) => t.title === 'wid3probe-widget');
  log('모드', mode);
  log('page 대상', list.map((t) => `${t.id.slice(0, 8)} ${t.title} ${t.url}`));
  const main = await cdp(mainT.webSocketDebuggerUrl);
  const wid = await cdp(widT.webSocketDebuggerUrl);
  await sleep(1500);
  const s0 = styles();
  log('창 스타일(시작 직후)', s0);
  log('앞 창(시작 직후)', fg());
  const W = s0.find((w) => w.title === 'wid3probe-widget');

  if (mode === 'offscreen') {
    log('위젯 page 살아 있음·화면 크기', await wid.ev('JSON.stringify({ w: innerWidth, h: innerHeight, x: screenX, y: screenY })'));
  }

  if (mode === 'reshow') {
    // 시험 창을 앞으로(실제 클릭) → 3초 뒤 Rust가 위젯 hide → show, 다시 3초 뒤 set_focus
    ps(['-Action', 'click', '-X', String(fw.x + 60), '-Y', String(fw.y + 50)]);
    log('앞 창(시험 창 클릭 뒤)', fg());
    await sleep(3000 + 1500 - 1500);
    await sleep(1500);
    log('앞 창(위젯 hide→show 뒤, 약 4.5초)', fg());
    log('위젯 스타일(show 뒤)', win('wid3probe-widget'));
    await sleep(3000);
    log('앞 창(위젯 set_focus 뒤, 약 7.5초)', fg());
  }

  if (mode === 'base' || mode === 'focusable') {
    // ① 시험 창 클릭 → 앞 창, 키 "aa"
    ps(['-Action', 'click', '-X', String(fw.x + 60), '-Y', String(fw.y + 50)]);
    log('키 aa', keys('aa'));
    await sleep(500);
    log('① 시험 창 클릭 → 앞 창 / 시험 창 글자', [fg(), formText()]);
    // ② 위젯 본문(끌기 영역 아님, 아래쪽) 클릭 → 앞 창? 키 "bb"
    ps(['-Action', 'click', '-X', String(W.x + Math.floor(W.w / 2)), '-Y', String(W.y + W.h - 15)]);
    log('키 bb', keys('bb'));
    await sleep(500);
    log('② 위젯 본문 클릭 → 앞 창 / 시험 창 글자 / 위젯 keydown / 위젯 focus·blur', [fg(), formText(), await wid.ev('window.__probe.keys'), await wid.ev('[window.__probe.focus, window.__probe.blur, document.hasFocus()]')]);
    // ③ 위젯 끌기 영역(app-region: drag, 위쪽 40px) 클릭 → 앞 창? 키 "cc"
    const W2 = win('wid3probe-widget');
    ps(['-Action', 'click', '-X', String(W2.x + 30), '-Y', String(W2.y + 10)]);
    log('키 cc', keys('cc'));
    await sleep(500);
    log('③ 위젯 끌기 영역 클릭 → 앞 창 / 시험 창 글자 / 위젯 keydown', [fg(), formText(), await wid.ev('window.__probe.keys')]);
    // ④ 위젯 끌기 영역을 실제 마우스로 끌기(+80,+50) → 위치가 바뀌나, 앞 창
    const before = win('wid3probe-widget');
    ps(['-Action', 'drag', '-X', String(before.x + 30), '-Y', String(before.y + 10), '-DX', '80', '-DY', '50']);
    await sleep(500);
    const afterDrag = win('wid3probe-widget');
    log('④ 끌기 전 → 뒤 위치 / 앞 창', [[before.x, before.y], [afterDrag.x, afterDrag.y], fg()]);
    log('키 dd', keys('dd'));
    await sleep(500);
    log('④ 끌기 뒤 키 → 시험 창 글자 / 위젯 keydown', [formText(), await wid.ev('window.__probe.keys')]);
  }

  if (mode === 'base') {
    // ⑤ 권한: 위젯 capability = ping + window start_dragging·hide·close. label 인자로 main에 닿는가
    for (const [n, c] of [['main', main], ['widget', wid]]) {
      for (const [cmd, a] of [['ping'], ['secret'], ['plugin:window|start_dragging', { label: 'main' }], ['plugin:window|set_always_on_top', { label: 'main', value: true }], ['plugin:window|set_focus', { label: 'widget' }], ['plugin:window|get_all_windows'], ['plugin:webview|get_all_webviews']]) {
        log(`⑤ [${n}] ${cmd} ${JSON.stringify(a ?? {})}`, await c.ev(inv(cmd, a)));
      }
    }
    log('⑤ main 보임(위젯이 main 숨기기 전)', win('wid3probe-main')?.visible ?? false);
    log('⑤ [widget] plugin:window|hide {label:main}', await wid.ev(inv('plugin:window|hide', { label: 'main' })));
    await sleep(800);
    log('⑤ main 보임(위젯이 label:main으로 숨긴 뒤)', win('wid3probe-main')?.visible ?? false);
    log('⑤ [widget] plugin:window|hide {label:없는창}', await wid.ev(inv('plugin:window|hide', { label: 'nope' })));

    // ⑥ 창 사이 통신·저장소·보안 문맥
    await wid.ev(`window.__bc.postMessage('from-widget'), localStorage.setItem('w3', 'W3-MARK'), 1`);
    await sleep(500);
    log('⑥ main이 받은 BroadcastChannel / storage 이벤트', await main.ev('JSON.stringify([window.__probe.bc, window.__probe.storage])'));
    log('⑥ 위젯 isSecureContext / serviceWorker 있음 / indexedDB 있음', await wid.ev(`JSON.stringify([isSecureContext, 'serviceWorker' in navigator, typeof indexedDB])`));
    log('⑥ 위젯 serviceWorker.register(p.js)', await wid.ev(`('serviceWorker' in navigator) ? navigator.serviceWorker.register('p.js').then((r) => 'ok ' + r.scope, (e) => 'err ' + e.name + ' ' + String(e.message).slice(0, 100)) : 'none'`));

    // ⑦ CSP: 인라인 스크립트·인라인 style 속성 — 막히고 위반 이벤트가 남는가(긍정 전제: 위반이 기록됨)
    await wid.ev(`(() => { const s = document.createElement('script'); s.textContent = 'window.__inl = 1'; document.body.append(s); const d = document.createElement('div'); d.innerHTML = '<p id=st style="color:red">x</p>'; document.body.append(d); return 1; })()`);
    await sleep(300);
    log('⑦ 위젯 인라인 스크립트 실행됨 / 인라인 style 적용(color) / 위반 이벤트', await wid.ev(`JSON.stringify([typeof window.__inl, getComputedStyle(document.getElementById('st')).color, window.__probe.violations])`));

    // ⑧ 같은 출처 이동: 위젯이 index.html로 → 권한은 창 이름(label) 기준인가 URL 기준인가
    await wid.ev(`setTimeout(() => { location.href = 'index.html?from=widget' }, 0), 1`);
    await sleep(1500);
    const l2 = await targets();
    log('⑧ 위젯 이동 뒤 page 대상(같은 id)', l2.map((t) => `${t.id.slice(0, 8)} ${t.title} ${t.url}`));
    const wid2 = await cdp(l2.find((t) => t.id === widT.id).webSocketDebuggerUrl);
    log('⑧ [위젯 창이 index.html] ping / secret', [await wid2.ev(inv('ping')), await wid2.ev(inv('secret'))]);
    await main.ev(`setTimeout(() => { location.href = 'widget.html?from=main' }, 0), 1`);
    await sleep(1500);
    const l3 = await targets();
    const main2 = await cdp(l3.find((t) => t.id === mainT.id).webSocketDebuggerUrl);
    log('⑧ [main 창이 widget.html] ping / secret', [await main2.ev(inv('ping')), await main2.ev(inv('secret'))]);
    log('⑧ 이동 뒤 page 대상 제목', l3.map((t) => `${t.id.slice(0, 8)} ${t.title} ${t.url}`));
    log('⑧ 창 제목(OS) — 문서 제목을 따라가나', styles().map((w) => w.title));

    // ⑨ 위젯 최소화(작업 표시줄 없음·테두리 없음) → 되돌릴 길이 있나
    const wt = styles().find((w) => w.topmost)?.title ?? 'wid3probe-widget';
    styles(wt, 'minimize');
    await sleep(800);
    log('⑨ 최소화 뒤 위젯', styles().find((w) => w.title === wt));
    styles(wt, 'restore');
    await sleep(800);
    log('⑨ 복원 뒤 위젯', styles().find((w) => w.title === wt));

    // ⑩ 위젯 닫기(WM_CLOSE) — main은 ⑤에서 숨김 상태. 보이는 창 0인데 프로세스·포트는?
    styles(wt, 'close');
    await sleep(2500);
    log('⑩ 위젯 닫은 뒤 보이는 창 / 프로세스 / 127.0.0.1:P', [styles().map((w) => w.title), alive(child.pid), await connectResult('127.0.0.1', P)]);
    log('⑩ 위젯 닫은 뒤 page 대상', (await targets()).map((t) => `${t.title} ${t.url}`));
  }
  main.close();
  wid.close();
} finally {
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  spawnSync('taskkill.exe', ['/PID', String(form.pid), '/T', '/F'], { stdio: 'ignore' });
  await waitFor(async () => (await connectResult('127.0.0.1', G)) !== 'connected' && (await connectResult('127.0.0.1', P)) !== 'connected', 30000, '포트 닫힘');
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
console.log(`정리 확인: wid3probe ${alive(child.pid) ? '남음' : '없음'}, 시험 창 ${alive(form.pid) ? '남음' : '없음'}, 디버깅·앱 포트 닫힘, 임시 폴더 ${existsSync(dir) ? '남음' : '지움'}`);
